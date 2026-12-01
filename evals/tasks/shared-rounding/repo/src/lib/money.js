/** Round an amount of money to whole cents. */
export function roundCents(amount) {
  return Math.round(amount * 100) / 100;
}
