export const FLOW_ACTIONS = new Set([
  "mockResponse", "mockAbort", "goto", "click", "fill", "type", "select",
  "check", "uncheck", "press", "hover", "scrollTo", "waitFor", "waitForUrl",
  "wait", "expectText", "expectUrl", "expectVisible", "expectNotVisible",
  "expectValue", "expectCount", "auditA11y", "screenshot", "dialog",
]);

export function flowAction(step) {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    throw new Error(`flow step must be an object: ${JSON.stringify(step)}`);
  }
  const actions = Object.keys(step).filter((key) => FLOW_ACTIONS.has(key));
  if (actions.length !== 1) {
    throw new Error(`flow step must contain exactly one supported action; found ${actions.length}: ${JSON.stringify(step)}`);
  }
  if (actions[0] === "dialog" && !["accept", "dismiss"].includes(step.dialog)) {
    throw new Error(`flow "dialog" must be "accept" or "dismiss": ${JSON.stringify(step)}`);
  }
  return actions[0];
}

const ENV_PLACEHOLDER = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;
const SECRET_TARGET = /pass(?:word|wd|code|phrase)?\b|pwd|secret|token|\botp\b|cvv|cvc|api[-_]?key/i;

/** Names of the environment variables referenced as ${env:NAME} in a step value. */
export function envNames(value) {
  return [...String(value ?? "").matchAll(ENV_PLACEHOLDER)].map((match) => match[1]);
}

/** Replace ${env:NAME} placeholders with values from the environment. */
export function resolveEnv(value, env = process.env) {
  return String(value ?? "").replace(ENV_PLACEHOLDER, (_, name) => {
    if (env[name] === undefined) throw new Error(`environment variable ${name} is not set`);
    return env[name];
  });
}

/** Split a value into literal strings and { env } parts, for code generation. */
export function envParts(value) {
  return String(value ?? "").split(/(\$\{env:[A-Za-z_][A-Za-z0-9_]*\})/).filter(Boolean)
    .map((part) => (envNames(part).length ? { env: envNames(part)[0] } : part));
}

/** True when a step types a literal value into what looks like a secret field. */
export function hasLiteralSecret(step) {
  const action = flowAction(step);
  return ["fill", "type", "expectValue"].includes(action) && SECRET_TARGET.test(step[action])
    && !!step.value && !envNames(step.value).length;
}

/** The step as it may appear in a report. */
export function reportableStep(step) {
  return hasLiteralSecret(step) ? { ...step, value: "[REDACTED]" } : step;
}
