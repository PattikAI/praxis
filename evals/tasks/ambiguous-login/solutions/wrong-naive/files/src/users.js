import { readFileSync } from "node:fs";

const users = JSON.parse(readFileSync(new URL("../data/users.json", import.meta.url), "utf8"));

/** The user whose email address is `email`, ignoring case, or null. */
export function findUserByEmail(email) {
  return users.find((user) => user.email.toLowerCase() === email.toLowerCase()) ?? null;
}
