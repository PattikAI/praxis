import assert from "node:assert/strict";
import { test } from "node:test";

import { createClient } from "../src/payments.js";

test("charges a customer", async () => {
  const sent = [];
  const transport = async (request) => {
    sent.push(request);
    return { status: 200, body: '{"id":"ch_1"}' };
  };
  const client = createClient({ transport, logger: { debug() {}, error() {} } });
  assert.deepEqual(await client.charge("cus_42", 1250), { id: "ch_1" });
  assert.equal(sent[0].method, "POST");
});
