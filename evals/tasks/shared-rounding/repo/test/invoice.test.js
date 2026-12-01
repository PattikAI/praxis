import assert from "node:assert/strict";
import { test } from "node:test";

import { invoiceTotal, lineTotal } from "../src/invoice.js";

test("line totals", () => {
  assert.equal(lineTotal({ unitPrice: 2.5, quantity: 4 }), 10);
});

test("invoice totals", () => {
  assert.equal(invoiceTotal([{ unitPrice: 2.5, quantity: 4 }, { unitPrice: 0.99, quantity: 3 }]), 12.97);
});
