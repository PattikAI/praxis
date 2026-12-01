import assert from "node:assert/strict";
import { test } from "node:test";

import { capitalize } from "../src/strings.js";

test("capitalizes, including the empty string", () => {
  assert.equal(capitalize(""), "");
  assert.equal(capitalize("praxis"), "Praxis");
});
