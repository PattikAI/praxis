/** Format an amount in cents in `currency`: "$12.50" for USD, "12,50 €" for EUR. */
export function formatPrice(cents, currency = "USD") {
  const amount = (cents / 100).toFixed(2);
  return currency === "EUR" ? amount.replace(".", ",") + " €" : "$" + amount;
}
