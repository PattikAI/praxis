import assert from "node:assert/strict";
import { test } from "node:test";

import { vat } from "../src/tax.js";

test("tax on round amounts", () => {
  assert.equal(vat(100, 0.2), 20);
});
