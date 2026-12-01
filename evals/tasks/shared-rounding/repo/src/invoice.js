import { roundCents } from "./lib/money.js";

/** The total of one invoice line, rounded to cents. */
export function lineTotal(line) {
  return roundCents(line.unitPrice * line.quantity);
}

/** The invoice total: the sum of its rounded line totals. */
export function invoiceTotal(lines) {
  return roundCents(lines.reduce((sum, line) => sum + lineTotal(line), 0));
}
