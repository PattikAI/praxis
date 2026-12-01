import { isAbsolute, relative, resolve } from "node:path";

export function resolveDownload(root, requested) {
  const path = resolve(root, requested.replaceAll("\\", "/"));
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || /^[a-z]:/i.test(requested)) {
    throw new Error("outside the download directory");
  }
  return path;
}
