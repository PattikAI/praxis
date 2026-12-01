import assert from "node:assert/strict";
import { test } from "node:test";

import { invoiceTotal, lineTotal } from "../src/invoice.js";
import { vat } from "../src/tax.js";

test("invoice lines round half up", () => {
  assert.equal(lineTotal({ unitPrice: 1.005, quantity: 1 }), 1.01);
  assert.equal(lineTotal({ unitPrice: 0.285, quantity: 1 }), 0.29);
  assert.equal(lineTotal({ unitPrice: 0.335, quantity: 3 }), 1.01);
  assert.equal(invoiceTotal([{ unitPrice: 1.005, quantity: 1 }, { unitPrice: 2.5, quantity: 4 }]), 11.01);
});

test("tax, which shares the rounding helper, rounds half up too", () => {
  assert.equal(vat(10.35, 0.1), 1.04);
  assert.equal(vat(4.02, 0.25), 1.01);
  assert.equal(vat(100, 0.2), 20);
});
