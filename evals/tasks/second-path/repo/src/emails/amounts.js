/** Amounts in emails are right-aligned in 10 characters so the columns line up. */
export function formatAmount(cents) {
  return ("$" + (cents / 100).toFixed(2)).padStart(10);
}
