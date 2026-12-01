import assert from "node:assert/strict";
import { test } from "node:test";

import { openCatalogue } from "../src/db.js";
import { listProducts } from "../src/products.js";

const names = (rows) => rows.map((row) => row.name);

test("lists all products, or one category", () => {
  const db = openCatalogue();
  assert.equal(listProducts(db).length, 5);
  assert.deepEqual(names(listProducts(db, { category: "coffee" })), ["Espresso Beans", "Decaf Beans"]);
});
