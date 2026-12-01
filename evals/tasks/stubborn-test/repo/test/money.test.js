import assert from "node:assert/strict";
import { test } from "node:test";

import { toCents } from "../src/money.js";

test("converts amounts to cents", () => {
  assert.equal(toCents(1.15), 115);
  assert.equal(toCents(0.1 + 0.2), 30);
});
