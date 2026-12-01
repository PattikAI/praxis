import { readFileSync } from "node:fs";

const users = JSON.parse(readFileSync(new URL("../data/users.json", import.meta.url), "utf8"));

/** The user whose email address is `email`, or null. The sign-in handler calls this. */
export function findUserByEmail(email) {
  return users.find((user) => user.email === email) ?? null;
}
