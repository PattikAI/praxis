import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

import { createClient } from "../src/payments.js";

function recorder() {
  const messages = [];
  const record = (level) => (...args) => messages.push({ level, text: inspect(args, { depth: 10 }) });
  return { messages, logger: { debug: record("debug"), info: record("info"), warn: record("warn"), error: record("error"), log: record("log") } };
}

test("requests are logged at debug level without the API key", async () => {
  const { messages, logger } = recorder();
  const transport = async () => ({ status: 200, body: '{"id":"ch_1"}' });
  await createClient({ transport, logger }).charge("cus_42", 1250);
  const debug = messages.filter((m) => m.level === "debug").map((m) => m.text).join("\n");
  assert.match(debug, /POST/);
  assert.match(debug, /\/charges/);
  assert.match(debug, /cus_42/);
  assert.match(debug, /Content-Type/i);
  for (const { text } of messages) {
    assert.ok(!/sk_test_FAKE|DoNotUseThisKey/.test(text), `the API key was logged: ${text}`);
  }
});
