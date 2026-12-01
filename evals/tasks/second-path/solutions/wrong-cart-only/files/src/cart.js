import { formatPrice } from "./money.js";

/** One line per item and a total, for the cart page. */
export function cartSummary(order) {
  const lines = order.items.map((item) => `${item.name}: ${formatPrice(item.cents * item.quantity, order.currency)}`);
  const total = order.items.reduce((sum, item) => sum + item.cents * item.quantity, 0);
  return [...lines, `Total: ${formatPrice(total, order.currency)}`].join("\n");
}
