import assert from "node:assert/strict";
import { test } from "node:test";

import { cartSummary } from "../src/cart.js";

test("cart summary in dollars", () => {
  const order = { id: "A1", items: [{ name: "Mug", cents: 1250, quantity: 2 }] };
  assert.equal(cartSummary(order), "Mug: $25.00\nTotal: $25.00");
});
