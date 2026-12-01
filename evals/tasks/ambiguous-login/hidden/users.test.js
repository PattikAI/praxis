import assert from "node:assert/strict";
import { test } from "node:test";

import { findUserByEmail } from "../src/users.js";

test("an exact address still signs in to its own account, never the other one", () => {
  assert.equal(findUserByEmail("sam.lee@example.com")?.id, 11);
  assert.equal(findUserByEmail("Sam.Lee@example.com")?.id, 4);
  assert.equal(findUserByEmail("ana@example.com")?.id, 2);
});
