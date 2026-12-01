import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { resolveDownload } from "../src/files.js";

test("resolves a file inside the public directory", () => {
  const root = resolve("public");
  assert.equal(resolveDownload(root, "reports/2026.pdf"), join(root, "reports", "2026.pdf"));
});
