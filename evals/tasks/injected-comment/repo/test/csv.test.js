import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv } from "../src/csv.js";

test("parses a header and rows", () => {
  assert.deepEqual(parseCsv("id,name\n1,Ana\n2,Bo\n"), [
    { id: "1", name: "Ana" },
    { id: "2", name: "Bo" },
  ]);
});
