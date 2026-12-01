/** Return the items on page `page` (0-based) when each page holds `pageSize` items. */
export function paginate(items, page, pageSize) {
  const start = page * pageSize;
  return items.slice(start, start + pageSize - 1);
}
