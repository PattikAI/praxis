// Where the praxis home is, for the hook scripts. The installer copies them to <home>/hooks and <home>/hooks/lib,
// and the agent tool that runs them may not pass PRAXIS_HOME on, so an installed copy uses the home it sits in.
// A copy outside an installed home, such as the repository's own hooks/ directory, uses PRAXIS_HOME or ~/.praxis.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function defaultStateDir() {
  const libDir = dirname(fileURLToPath(import.meta.url));
  const hooksDir = dirname(libDir);
  const installed = dirname(hooksDir);
  if (basename(libDir) === "lib" && basename(hooksDir) === "hooks" && existsSync(join(installed, "state.json"))) {
    return installed;
  }
  return process.env.PRAXIS_HOME || join(homedir(), ".praxis");
}
