import assert from "node:assert/strict";
import { test } from "node:test";

import { findUserByEmail } from "../src/users.js";

test("finds a user by email", () => {
  assert.equal(findUserByEmail("ana@example.com").name, "Ana Ruiz");
  assert.equal(findUserByEmail("nobody@example.com"), null);
});
