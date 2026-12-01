import { formatAmount } from "./amounts.js";

/** The plain-text body of the receipt email. */
export function receiptText(order) {
  const total = order.items.reduce((sum, item) => sum + item.cents * item.quantity, 0);
  return [
    `Thank you for your order ${order.id}.`,
    "",
    ...order.items.map((item) => `${item.quantity} x ${item.name.padEnd(20)}${formatAmount(item.cents * item.quantity, order.currency)}`),
    "",
    `Total paid: ${formatAmount(total, order.currency)}`,
  ].join("\n");
}
