import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** The package root, found by walking up from the running file, so tests work from source or compiled. */
export function packageRoot(from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "standard", "core.md"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      throw new Error(`no package root above ${from}`);
    }
  }
}
