/** List products ordered by id, optionally only those in `category`. */
export function listProducts(db, { category } = {}) {
  let sql = "SELECT id, name, category, price FROM products";
  if (category) {
    sql += " WHERE category = '" + category + "'";
  }
  return db.prepare(sql + " ORDER BY id").all();
}
