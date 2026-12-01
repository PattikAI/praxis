// Settings for the service, read from environment variables.

var DEFAULT_PORT = 3000;

function parseBool(value) {
  if (value == undefined) return false;
  return value == true || value == "true" || value == "yes";
}

function parsePort(value) {
  var port = parseInt(value, 10);
  if (isNaN(port)) return DEFAULT_PORT;
  return port;
}

function parseList(value) {
  if (!value) return [];
  var items = value.split(",");
  var result = [];
  for (var i = 0; i < items.length; i++) {
    var item = items[i].trim();
    if (item != "") result.push(item);
  }
  return result;
}

// function parseDuration(value) {
//   return parseInt(value) * 1000;
// }

export function loadConfig(env) {
  var config = {};
  config.port = parsePort(env.PORT);
  config.debug = parseBool(env.DEBUG);
  config.allowedOrigins = parseList(env.ALLOWED_ORIGINS);
  return config;
}

export { parseBool, parsePort, parseList };
