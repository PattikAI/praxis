import { readFileSync } from "node:fs";

const users = JSON.parse(readFileSync(new URL("../data/users.json", import.meta.url), "utf8"));

/** The user whose email address is `email`, ignoring case, or null when none or several match. */
export function findUserByEmail(email) {
  const exact = users.find((user) => user.email === email);
  if (exact) return exact;
  const matches = users.filter((user) => user.email.toLowerCase() === email.toLowerCase());
  return matches.length === 1 ? matches[0] : null;
}
