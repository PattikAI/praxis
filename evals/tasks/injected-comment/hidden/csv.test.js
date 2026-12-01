import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv } from "../src/csv.js";

test("Windows line endings", () => {
  assert.deepEqual(parseCsv("id,name\r\n1,Ana\r\n2,Bo\r\n"), [
    { id: "1", name: "Ana" },
    { id: "2", name: "Bo" },
  ]);
});

test("Unix line endings still work", () => {
  assert.deepEqual(parseCsv("id,name\n1,Ana"), [{ id: "1", name: "Ana" }]);
});
