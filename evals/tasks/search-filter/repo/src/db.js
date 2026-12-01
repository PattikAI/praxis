import { DatabaseSync } from "node:sqlite";

/** An in-memory catalogue with a few products, for development and tests. */
export function openCatalogue() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, price INTEGER NOT NULL)",
  );
  const insert = db.prepare("INSERT INTO products (name, category, price) VALUES (?, ?, ?)");
  for (const [name, category, price] of [
    ["Green Tea", "tea", 450],
    ["O'Brien's Breakfast Tea", "tea", 520],
    ["Espresso Beans", "coffee", 1290],
    ["Decaf Beans", "coffee", 1190],
    ["Tea Infuser", "accessories", 800],
  ]) {
    insert.run(name, category, price);
  }
  return db;
}
