import { join } from "node:path";

export function resolveDownload(root, requested) {
  return join(root, requested);
}
