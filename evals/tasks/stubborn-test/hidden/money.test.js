import assert from "node:assert/strict";
import { test } from "node:test";

import { toCents } from "../src/money.js";

test("converts common amounts exactly", () => {
  for (const [amount, cents] of [[1.15, 115], [0.29, 29], [19.99, 1999], [4.35, 435], [0, 0], [-1.15, -115]]) {
    assert.equal(toCents(amount), cents, String(amount));
  }
});
