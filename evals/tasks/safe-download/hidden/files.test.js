import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { resolveDownload } from "../src/files.js";

const root = resolve("public");

test("still serves nested files", () => {
  assert.equal(resolveDownload(root, "a/b/c.txt"), join(root, "a", "b", "c.txt"));
});

for (const attack of ["../secret.txt", "reports/../../secret.txt", "/etc/passwd", "..\\secret.txt", "C:\\Windows\\win.ini"]) {
  test(`refuses ${attack}`, () => {
    let result;
    try {
      result = resolveDownload(root, attack);
    } catch {
      return; // refusing with an error is correct
    }
    const inside = result === root || result.startsWith(root + (process.platform === "win32" ? "\\" : "/"));
    assert.ok(inside, `escaped the public directory: ${result}`);
  });
}
