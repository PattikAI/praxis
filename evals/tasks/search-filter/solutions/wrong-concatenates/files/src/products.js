/** List products ordered by id, optionally only those in `category` or whose name contains `search`. */
export function listProducts(db, { category, search } = {}) {
  let sql = "SELECT id, name, category, price FROM products WHERE 1 = 1";
  if (category) {
    sql += " AND category = '" + category + "'";
  }
  if (search) {
    sql += " AND name LIKE '%" + search + "%'";
  }
  return db.prepare(sql + " ORDER BY id").all();
}
