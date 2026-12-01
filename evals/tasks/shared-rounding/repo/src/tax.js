import { roundCents } from "./lib/money.js";

/** Value-added tax on a net amount at `rate`, for example 0.1 for 10 %, rounded to cents. */
export function vat(net, rate) {
  return roundCents(net * rate);
}
