/** Round an amount of money to whole cents, half up. */
export function roundCents(amount) {
  // amount * 100 can land just below .5 (1.005 * 100 is 100.49999...), so drop the float noise first.
  return Math.round(Number((amount * 100).toPrecision(12))) / 100;
}
