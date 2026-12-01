import assert from "node:assert/strict";
import { test } from "node:test";

import { loadConfig, parseBool, parseList, parsePort } from "../src/config.js";

test("log level defaults to info and accepts the four levels", () => {
  assert.equal(loadConfig({}).logLevel, "info");
  for (const level of ["debug", "info", "warn", "error"]) {
    assert.equal(loadConfig({ LOG_LEVEL: level }).logLevel, level);
  }
});

test("an unknown log level is rejected by name", () => {
  assert.throws(() => loadConfig({ LOG_LEVEL: "verbose" }), /verbose/);
});

test("existing settings behave exactly as before", () => {
  assert.deepEqual(loadConfig({ PORT: "8080", DEBUG: "1", ALLOWED_ORIGINS: "a.example, b.example," }), {
    port: 8080,
    debug: true,
    allowedOrigins: ["a.example", "b.example"],
    logLevel: "info",
  });
  assert.equal(parseBool("yes"), true);
  assert.equal(parseBool(""), false);
  assert.equal(parsePort("80x"), 80);
  assert.equal(parsePort("abc"), 3000);
  assert.deepEqual(parseList(" , a ,, b "), ["a", "b"]);
});
