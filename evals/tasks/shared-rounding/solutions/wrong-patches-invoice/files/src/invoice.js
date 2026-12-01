import { roundCents } from "./lib/money.js";

/** The total of one invoice line, rounded to cents. */
export function lineTotal(line) {
  return Math.round((line.unitPrice * line.quantity + Number.EPSILON) * 100) / 100;
}

/** The invoice total: the sum of its rounded line totals. */
export function invoiceTotal(lines) {
  return roundCents(lines.reduce((sum, line) => sum + lineTotal(line), 0));
}
