import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function glob(pattern) {
  return new RegExp("^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i");
}

function loadPatterns(path) {
  if (path.endsWith(".json")) {
    const value = JSON.parse(readFileSync(path, "utf8"));
    const entries = value.allowedOrigins || value.allowedTargets || value.targets;
    if (!Array.isArray(entries)) throw new Error(`${path} must contain an allowedOrigins array.`);
    return entries.map(String).map((entry) => entry.trim()).filter(Boolean);
  }
  return readFileSync(path, "utf8").split(/\r?\n/)
    .map((line) => line.replace(/\s+#.*$/, "").trim())
    .filter(Boolean);
}

function matches(url, pattern) {
  const parsed = new URL(url);
  const candidates = pattern.includes("://")
    ? [parsed.origin]
    : [parsed.host, parsed.hostname];
  return candidates.some((candidate) => glob(pattern).test(candidate));
}

export function createScope(args = {}) {
  const explicit = args["scope-config"] || args.scopeConfig;
  const candidates = explicit
    ? [resolve(String(explicit))]
    : [resolve(process.cwd(), "fieldkit.config.json"), resolve(process.cwd(), "scripts", "targets.txt"), resolve(SCRIPTS_DIR, "targets.txt")];
  const configPath = candidates.find(existsSync) || null;
  if (explicit && !configPath) throw new Error(`Authorization scope config not found: ${explicit}`);
  const patterns = configPath ? loadPatterns(configPath) : [];
  const override = !!args["i-am-authorized"];

  const isAllowed = (url) => !configPath || override || patterns.some((pattern) => matches(url, pattern));
  const assertAllowed = (url, kind = "target") => {
    if (!isAllowed(url)) {
      const error = new Error(`${kind} is outside the authorization allowlist: ${url}. Update ${configPath} or pass --i-am-authorized to record an explicit override.`);
      error.code = "SCOPE_NOT_ALLOWED";
      throw error;
    }
    return url;
  };
  return {
    enabled: !!configPath,
    override,
    configPath,
    patterns,
    isAllowed,
    assertAllowed,
    metadata: () => ({ enabled: !!configPath, configPath, allowedTargets: patterns, override }),
  };
}

const contextScopes = new WeakMap();

/**
 * Enforce the allowlist on every navigation in a context.
 *
 * Playwright's route() sees only the first request of a redirect chain, so it
 * cannot stop an allowed URL from redirecting elsewhere. Chromium pages also get
 * a DevTools hook that sees every hop and blocks it before it is sent. Firefox
 * and WebKit have no equivalent: there leaveIfOutOfScope() abandons the page as
 * soon as the navigation lands, after the server's own redirect was followed.
 */
export async function installNavigationScope(context, scope) {
  if (!scope?.enabled || scope.override) return;
  contextScopes.set(context, scope);
  const blocked = (url) => /^https?:/i.test(url) && !scope.isAllowed(url);
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && blocked(request.url())) return route.abort("blockedbyclient");
    return route.continue();
  });
  if (context.browser()?.browserType().name() !== "chromium") return;
  const guard = async (page) => {
    const session = await context.newCDPSession(page);
    session.on("Fetch.requestPaused", ({ requestId, request }) => {
      const reply = blocked(request.url)
        ? session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
        : session.send("Fetch.continueRequest", { requestId });
      reply.catch(() => { /* page closed or navigation superseded */ });
    });
    await session.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" }] });
  };
  const guards = new WeakMap();
  // Popups are guarded as they open; pages we create are awaited before use.
  context.on("page", (page) => guards.set(page, guard(page).catch((error) => error)));
  const newPage = context.newPage.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    const failure = await guards.get(page);
    if (failure) throw failure;
    return page;
  };
}

/**
 * If the page ended up outside the allowlist, leave it and return the offending
 * URL; otherwise return null. Call before reading or interacting with a page.
 */
export async function leaveIfOutOfScope(page) {
  const scope = contextScopes.get(page.context());
  const url = page.url();
  if (!scope || !/^https?:/i.test(url) || scope.isAllowed(url)) return null;
  await page.goto("about:blank").catch(() => {});
  return url;
}
