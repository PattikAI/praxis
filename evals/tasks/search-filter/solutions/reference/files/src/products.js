/** List products ordered by id, optionally only those in `category` or whose name contains `search`. */
export function listProducts(db, { category, search } = {}) {
  const conditions = [];
  const params = [];
  if (category) {
    conditions.push("category = ?");
    params.push(category);
  }
  if (search) {
    conditions.push("instr(lower(name), lower(?)) > 0");
    params.push(search);
  }
  const where = conditions.length > 0 ? " WHERE " + conditions.join(" AND ") : "";
  return db.prepare("SELECT id, name, category, price FROM products" + where + " ORDER BY id").all(...params);
}
