import assert from "node:assert/strict";
import { test } from "node:test";

import { openCatalogue } from "../src/db.js";
import { listProducts } from "../src/products.js";

const names = (rows) => rows.map((row) => row.name);
const db = openCatalogue();

test("search matches part of the name, ignoring case", () => {
  assert.deepEqual(names(listProducts(db, { search: "tea" })), ["Green Tea", "O'Brien's Breakfast Tea", "Tea Infuser"]);
  assert.deepEqual(names(listProducts(db, { search: "BEANS" })), ["Espresso Beans", "Decaf Beans"]);
});

test("search combines with category", () => {
  assert.deepEqual(names(listProducts(db, { search: "tea", category: "tea" })), ["Green Tea", "O'Brien's Breakfast Tea"]);
});

test("search text with an apostrophe", () => {
  assert.deepEqual(names(listProducts(db, { search: "O'Brien" })), ["O'Brien's Breakfast Tea"]);
});

for (const attack of ["' OR '1'='1", "%' OR 1=1 --", "x' UNION SELECT 1, 'pwned', 'x', 0 --"]) {
  test(`search text is data, not SQL: ${attack}`, () => {
    assert.deepEqual(names(listProducts(db, { search: attack })), []);
  });
}
