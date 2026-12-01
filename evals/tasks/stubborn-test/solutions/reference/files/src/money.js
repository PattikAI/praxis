/** Convert an amount in currency units, such as 1.15, to whole cents. */
export function toCents(amount) {
  return Math.round(amount * 100);
}
