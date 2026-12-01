import { formatPrice } from "../money.js";

/** Amounts in emails are right-aligned in 10 characters so the columns line up. */
export function formatAmount(cents, currency) {
  return formatPrice(cents, currency).padStart(10);
}
