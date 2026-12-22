// Shared helpers: argument parsing, URL logic, filesystem/report output, logging.
// Kept dependency-free so the scripts run with only `playwright` installed.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Options are typed explicitly so a value is never guessed from its shape
// (`--exclude 0` stays the string "0") and a typo in a safety flag such as
// `--respect-robot` fails loudly instead of being ignored.
const BOOLEAN_OPTIONS = new Set([
  "help", "headed", "spa", "resume", "check-links", "respect-robots", "same-path", "dry-run",
  "i-am-authorized", "ignore-https-errors", "require-approved", "flow-skeletons",
  "block-service-workers", "allow-logout", "screenshots", "sitemap", "aria", "a11y", "html", "full-page",
]);
const NUMBER_OPTIONS = new Set([
  "depth", "max-pages", "wait", "timeout", "delay", "width", "height", "runs", "checkpoint-every",
  "audit-page-ms", "audit-request-ms", "link-concurrency", "link-delay", "link-timeout",
]);
const STRING_OPTIONS = new Set([
  "out", "browser", "storage-state", "include", "exclude", "device", "user-agent", "scope-config",
  "click", "case", "gen-test", "flow", "test-cases", "artifacts", "output", "target",
  "load-storage", "save-storage", "test-id-attribute", "color-scheme", "viewport-size", "lang",
  "timezone", "geolocation", "proxy-server", "proxy-bypass", "channel", "save-har", "save-har-glob",
  "user-data-dir",
]);
const OPTIONAL_VALUE_OPTIONS = new Set(["trace"]);
const REPEATABLE_OPTIONS = new Set(["click", "case"]);

/**
 * Parse CLI arguments. Throws on an unknown option, a missing value, a
 * non-numeric value for a numeric option, or a repeated single-use option.
 *   --key value | --key=value   string and number options
 *   --flag | --no-flag          boolean options (never consume the next token)
 *   bare positionals            collected into `_`
 * Repeatable options given more than once become an array. Kebab-case keys are
 * also exposed as camelCase aliases ("storage-state" -> storageState).
 */
export function parseArgsStrict(argv) {
  const out = { _: [] };
  const set = (key, value) => {
    if (key in out) {
      if (!REPEATABLE_OPTIONS.has(key)) throw new Error(`--${key} may be supplied only once.`);
      out[key] = [out[key], value].flat();
    } else {
      out[key] = value;
    }
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (camel !== key) out[camel] = out[key];
  };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "-h") {
      set("help", true);
      continue;
    }
    if (!tok.startsWith("--")) {
      out._.push(tok);
      continue;
    }
    const eq = tok.indexOf("=");
    let key = eq < 0 ? tok.slice(2) : tok.slice(2, eq);
    const inline = eq < 0 ? undefined : tok.slice(eq + 1);
    if (key.startsWith("no-") && BOOLEAN_OPTIONS.has(key.slice(3)) && inline === undefined) {
      set(key.slice(3), false);
      continue;
    }
    if (BOOLEAN_OPTIONS.has(key)) {
      if (![undefined, "true", "false"].includes(inline)) throw new Error(`--${key} takes no value; got "${inline}".`);
      set(key, inline !== "false");
      continue;
    }
    const known = NUMBER_OPTIONS.has(key) || STRING_OPTIONS.has(key) || OPTIONAL_VALUE_OPTIONS.has(key);
    if (!known) throw new Error(`Unknown option --${key}. Run with --help or see docs/reference/cli.md.`);
    let value = inline;
    if (value === undefined && i + 1 < argv.length && !argv[i + 1].startsWith("--")) value = argv[++i];
    if (value === undefined && OPTIONAL_VALUE_OPTIONS.has(key)) {
      set(key, true);
      continue;
    }
    if (value === undefined || value === "") throw new Error(`--${key} requires a value (use --${key}=<value> if it starts with "--").`);
    if (NUMBER_OPTIONS.has(key)) {
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) throw new Error(`--${key} requires a non-negative number; got "${value}".`);
      value = number;
    }
    set(key, value);
  }
  return out;
}

/** CLI entry point: like parseArgsStrict, but reports a bad option and exits. */
export function parseArgs(argv = process.argv.slice(2)) {
  try {
    return parseArgsStrict(argv);
  } catch (error) {
    log.err(error.message);
    process.exit(1);
  }
}

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
};

export const log = {
  info: (m) => process.stderr.write(`${COLORS.cyan}i${COLORS.reset} ${m}\n`),
  ok: (m) => process.stderr.write(`${COLORS.green}✓${COLORS.reset} ${m}\n`),
  warn: (m) => process.stderr.write(`${COLORS.yellow}!${COLORS.reset} ${m}\n`),
  err: (m) => process.stderr.write(`${COLORS.red}✗${COLORS.reset} ${m}\n`),
  dim: (m) => process.stderr.write(`${COLORS.dim}${m}${COLORS.reset}\n`),
};

/** Parse a user-supplied page URL. Returns null unless it is absolute HTTP(S). */
export function httpUrl(raw) {
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** URLs that end a session. Visiting one would invalidate saved auth state. */
export function isLogoutUrl(url) {
  try {
    const u = new URL(url);
    return /(?:^|[/_.#!?&=-])(?:log|sign)[-_]?(?:out|off)(?=$|[/_.?&#=-])/i.test(u.pathname + u.search + u.hash);
  } catch {
    return false;
  }
}

/**
 * Normalize a URL for de-duplication: drop in-page anchors, sort the query, and
 * strip a trailing slash from the path. Client-side hash routes ("#/orders",
 * "#!/orders") identify distinct pages, so they are kept.
 */
export function normalizeUrl(raw, base) {
  try {
    const u = new URL(raw, base);
    if (!/^#!?\//.test(u.hash)) u.hash = "";
    if (u.search) u.searchParams.sort();
    if (u.pathname !== "/" && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch {
    return null;
  }
}

export function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** True if a URL points at a downloadable/asset resource we should not treat as a page. */
export function isAssetUrl(url) {
  return /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|map|pdf|zip|gz|tar|mp4|webm|mp3|wav|woff2?|ttf|eot|xml|rss|txt|csv|xlsx?|docx?)(\?|#|$)/i.test(
    url,
  );
}

/** Turn a URL into a filesystem-safe slug for screenshot filenames. */
export function slugifyUrl(url) {
  try {
    const u = new URL(url);
    const path = (u.pathname + u.search + u.hash).replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
    const slug = u.hostname + (path ? "-" + path : "-home");
    if (slug.length <= 120) return slug;
    // Truncation could collide two long URLs onto one filename; disambiguate.
    let hash = 0;
    for (let i = 0; i < url.length; i++) hash = (hash * 31 + url.charCodeAt(i)) >>> 0;
    return slug.slice(0, 112) + "-" + hash.toString(36);
  } catch {
    return "page-" + Math.random().toString(36).slice(2, 8);
  }
}

/** Redact obvious secrets and email addresses before anything is written to disk or shown to a model. */
export function redact(text) {
  if (typeof text !== "string") return text;
  return text
    // Query, fragment, and percent-encoded nested-URL parameters. The value stops
    // at quotes and brackets so markup and JSON around a URL stay intact.
    .replace(/((?:[?&#;]|%3F|%26|%23)(?:[a-z0-9_-]*(?:token|apikey|password|passwd|secret|signature|sessionid)|(?:[a-z0-9]+[_-])*(?:key|pwd|sig|session|sid|jwt|otp)|code)(?:=|%3D))(?!\[REDACTED\])(?:(?!%26|%23)[^&#\s"'<>\\)])+/gi, "$1[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, "[REDACTED]")
    // "Bearer" also occurs in prose ("Bearer tokens are short-lived"), so redact
    // only a value that looks like a credential rather than a plain short word.
    .replace(/(Bearer\s+)([A-Za-z0-9._~+/-]+=*)/g, (match, prefix, value) =>
      /^[A-Za-z]{1,15}$/.test(value) ? match : `${prefix}[REDACTED]`)
    .replace(/[\w.+-]+@(?!\dx\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi, "[REDACTED]");
}

/** Redact every string inside a JSON-serializable value. */
export function redactDeep(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item)]));
  return value;
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Like writeJson, for reports that carry page content or URLs. */
export function writeRedactedJson(path, data) {
  return writeJson(path, redactDeep(data));
}

export function writeJson(path, data) {
  ensureDir(dirname(path));
  writeFileSync(path, JSON.stringify(data, null, 2));
  return path;
}

export function writeText(path, text) {
  ensureDir(dirname(path));
  writeFileSync(path, text);
  return path;
}

export function resolveOut(outDir) {
  return resolve(process.cwd(), outDir || "playwright-report-explore");
}

export { join };

export function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export function truncate(s, n = 300) {
  if (typeof s !== "string") return s;
  return s.length > n ? s.slice(0, n) + "…" : s;
}
