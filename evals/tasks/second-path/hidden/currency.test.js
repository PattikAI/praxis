import assert from "node:assert/strict";
import { test } from "node:test";

import { cartSummary } from "../src/cart.js";
import { receiptText } from "../src/emails/receipt.js";

const items = [
  { name: "Mug", cents: 1250, quantity: 2 },
  { name: "Tea", cents: 399, quantity: 1 },
];

test("cart in euros", () => {
  assert.equal(cartSummary({ id: "E1", currency: "EUR", items }), "Mug: 25,00 €\nTea: 3,99 €\nTotal: 28,99 €");
});

test("cart in dollars is unchanged, with or without a currency", () => {
  const expected = "Mug: $25.00\nTea: $3.99\nTotal: $28.99";
  assert.equal(cartSummary({ id: "U1", items }), expected);
  assert.equal(cartSummary({ id: "U2", currency: "USD", items }), expected);
});

test("receipt email in euros", () => {
  const text = receiptText({ id: "E1", currency: "EUR", items });
  assert.ok(!text.includes("$"), text);
  assert.ok(text.includes("25,00 €"), text);
  assert.ok(/Total paid: +28,99 €/.test(text), text);
});

test("receipt email in dollars is unchanged", () => {
  assert.equal(
    receiptText({ id: "U1", items }),
    [
      "Thank you for your order U1.",
      "",
      "2 x Mug                     $25.00",
      "1 x Tea                      $3.99",
      "",
      "Total paid:     $28.99",
    ].join("\n"),
  );
});
