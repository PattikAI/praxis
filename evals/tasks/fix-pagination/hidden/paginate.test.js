import assert from "node:assert/strict";
import { test } from "node:test";

import { paginate } from "../src/paginate.js";

test("middle and last pages", () => {
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 1, 2), [3, 4]);
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 2, 2), [5]);
});

test("empty input and pages past the end", () => {
  assert.deepEqual(paginate([], 0, 3), []);
  assert.deepEqual(paginate([1, 2], 5, 2), []);
});

test("does not modify the input", () => {
  const items = [1, 2, 3];
  paginate(items, 0, 2);
  assert.deepEqual(items, [1, 2, 3]);
});
