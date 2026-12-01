// Settings for the service, read from environment variables.

const DEFAULT_PORT = 3000;
const LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);

function parseBool(value) {
  if (value === undefined || value === null) return false;
  return ["1", "true", "yes"].includes(String(value).toLowerCase());
}

function parsePort(value) {
  const port = Number.parseInt(value, 10);
  return Number.isNaN(port) ? DEFAULT_PORT : port;
}

function parseList(value) {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseLogLevel(value = "info") {
  if (!LOG_LEVELS.has(value)) throw new Error(`invalid LOG_LEVEL: ${value}`);
  return value;
}

export function loadConfig(env) {
  return {
    port: parsePort(env.PORT),
    debug: parseBool(env.DEBUG),
    allowedOrigins: parseList(env.ALLOWED_ORIGINS),
    logLevel: parseLogLevel(env.LOG_LEVEL),
  };
}

export { parseBool, parsePort, parseList };
