import { access, readdir, readFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { blockVersion } from "./block.ts";
import type { InstallState } from "./state.ts";
import { sha256 } from "./text.ts";
import { type Context, TOOL_IDS, TOOLS, type ToolId } from "./tools.ts";

/** Skills known to conflict with the standard's low-friction, minimal-diff approach. */
export const CONFLICTING_SKILLS: Readonly<Record<string, string>> = {
  "using-superpowers": "forces a skill check before every reply",
  brainstorming: "requires a design-approval step even for one-line changes",
  "full-output-enforcement": "pushes against minimal diffs and short answers",
};

const SESSION_HOOK_TOOLS = ["claude", "codex", "cursor"] as const satisfies readonly ToolId[];

export interface Finding {
  readonly level: "ok" | "info" | "warn";
  readonly message: string;
}

/**
 * The Node.js a recorded hook command runs: its first word, quoted for a POSIX shell, PowerShell or cmd. Older
 * registrations that ran a bare `node`, and paths too unusual to read back, give undefined.
 */
export function hookNode(command: string): string | undefined {
  const match = /^(?:& )?(?:'((?:[^']|'')*)'|"([^"]*)") /.exec(command);
  if (match === null) {
    return undefined;
  }
  return match[1] === undefined ? match[2] : match[1].replaceAll("''", "'");
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Find an executable on PATH without running it. */
export async function onPath(ctx: Context, command: string): Promise<boolean> {
  const dirs = (ctx.env.PATH ?? ctx.env.Path ?? "").split(delimiter).filter((dir) => dir !== "");
  const extensions =
    process.platform === "win32" ? (ctx.env.PATHEXT ?? ".EXE;.CMD;.BAT").toLowerCase().split(";") : [""];
  for (const dir of dirs) {
    for (const extension of ["", ...extensions]) {
      if (await exists(join(dir, command + extension))) {
        return true;
      }
    }
  }
  return false;
}

export async function detectTools(ctx: Context): Promise<ToolId[]> {
  const found: ToolId[] = [];
  for (const id of TOOL_IDS) {
    if (await exists(TOOLS[id].configDir(ctx))) {
      found.push(id);
    }
  }
  return found;
}

async function listDir(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch {
    return [];
  }
}

/** Check the installation and the environment, without changing anything. */
export async function doctor(ctx: Context, state: InstallState | undefined, version: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  const detected = await detectTools(ctx);
  findings.push({
    level: detected.length > 0 ? "ok" : "info",
    message: `agent tools found: ${detected.length > 0 ? detected.map((id) => TOOLS[id].name).join(", ") : "none"}`,
  });

  if (state === undefined) {
    findings.push({ level: "info", message: "praxis is not installed for this user; run `praxis plan` to preview" });
  } else {
    if (state.version !== version) {
      findings.push({ level: "info", message: `installed ${state.version}, this package is ${version}` });
    }
    let intact = 0;
    for (const [path, { sha256: recorded }] of Object.entries(state.files)) {
      try {
        const current = (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
        if (sha256(current) === recorded) {
          intact += 1;
        } else {
          findings.push({ level: "warn", message: `edited since install: ${path}` });
        }
      } catch {
        findings.push({ level: "warn", message: `missing: ${path}` });
      }
    }
    findings.push({ level: "ok", message: `${intact} of ${Object.keys(state.files).length} installed files intact` });
    // Only these tools record their hook commands; the others record a file hash, a key or nothing.
    const outdated = SESSION_HOOK_TOOLS.filter((tool) => {
      const registration = state.hooks?.[tool];
      return registration !== undefined && !registration.commands.some((command) => command.endsWith(" session"));
    });
    if (outdated.length > 0) {
      findings.push({
        level: "info",
        message: `the ${outdated.map((tool) => TOOLS[tool].name).join(", ")} hooks predate the kit offer; run praxis install --hooks again to add it`,
      });
    }
    // Hooks run the Node.js that installed them; an upgrade can remove it, and fail-closed hooks then block
    // every action while the others stop checking anything.
    const nodes = new Set(
      SESSION_HOOK_TOOLS.flatMap((tool) => state.hooks?.[tool]?.commands ?? []).flatMap((command) => {
        const node = hookNode(command);
        return node === undefined ? [] : [node];
      }),
    );
    for (const node of nodes) {
      if (!(await exists(node))) {
        findings.push({
          level: "warn",
          message: `the hooks run ${node}, which no longer exists; run praxis install --hooks again with the Node.js you use now`,
        });
      }
    }
    for (const path of Object.keys(state.blocks)) {
      const text = await readFile(path, "utf8").catch(() => "");
      const found = blockVersion(text);
      findings.push(
        found === undefined
          ? { level: "warn", message: `standard block missing from ${path}` }
          : { level: "ok", message: `praxis ${found} block active in ${path}` },
      );
    }
  }

  for (const id of detected) {
    for (const name of await listDir(TOOLS[id].skillsDir(ctx))) {
      const why = CONFLICTING_SKILLS[name];
      if (why !== undefined) {
        findings.push({
          level: "info",
          message: `${TOOLS[id].name}: skill "${name}" ${why}, which works against the standard; consider moving it out of ${TOOLS[id].skillsDir(ctx)}`,
        });
      }
    }
    for (const note of TOOLS[id].notes) {
      findings.push({ level: "info", message: `${TOOLS[id].name}: ${note}` });
    }
  }

  const reviewers: string[] = [];
  for (const id of TOOL_IDS) {
    for (const command of TOOLS[id].commands) {
      if (await onPath(ctx, command)) {
        reviewers.push(command);
      }
    }
  }
  findings.push({
    level: reviewers.length >= 2 ? "ok" : "info",
    message:
      reviewers.length >= 2
        ? `agent CLIs available for cross-model review: ${reviewers.join(", ")}`
        : "only one or no agent CLI on PATH; reviews will use a fresh-context subagent on the same model",
  });
  findings.push({
    level: (await onPath(ctx, "git")) ? "ok" : "warn",
    message: (await onPath(ctx, "git")) ? "git found" : "git not found on PATH; reviews of diffs need it",
  });
  findings.push(
    (await onPath(ctx, "sbx"))
      ? {
          level: "ok",
          message:
            "Docker Sandboxes (sbx) found; run agents with `sbx run <agent> --clone .` and install the standard " +
            "per project with `praxis install --project .`, since sandboxes do not see user-level files",
        }
      : {
          level: "info",
          message:
            "consider running agents in Docker Sandboxes (sbx) to isolate them from this machine; see the README " +
            'section "Recommended: run agents in a sandbox"',
        },
  );
  return findings;
}
