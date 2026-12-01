#!/usr/bin/env node
// praxis hooks for GitHub Copilot CLI. Usage: `node copilot.mjs guard` (preToolUse) or `node copilot.mjs stop`
// (agentStop). Docs: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-hooks-reference
// Copilot reports the shell as tool "bash" (or "powershell" on Windows) and file edits as "edit" and "create";
// toolArgs may arrive as an object or as a JSON string.

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { kitOffer } from "./lib/kits-core.mjs";
import { logGuard } from "./lib/log.mjs";
import { readInput, unreadableReason, write } from "./lib/io.mjs";

function args(input) {
  if (typeof input.toolArgs === "string") {
    try {
      return JSON.parse(input.toolArgs);
    } catch {
      return { command: input.toolArgs };
    }
  }
  return input.toolArgs ?? {};
}

function guard(input) {
  if (input.unreadable) {
    return unreadableReason(input);
  }
  const toolArgs = args(input);
  switch (input.toolName) {
    case "bash":
      return checkShell(toolArgs.command, "posix");
    case "powershell":
      return checkShell(toolArgs.command, "powershell");
    default:
      return checkEdits(toolArgs, input.cwd);
  }
}

const input = await readInput();
const mode = process.argv[2];

if (mode === "guard") {
  let reason;
  try {
    reason = guard(input);
  } catch (error) {
    reason = `the guard failed (${error.message}), so the action is refused`;
  }
  logGuard("copilot", reason, input.cwd);
  if (reason !== undefined) {
    write({
      permissionDecision: "deny",
      permissionDecisionReason: `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`,
    });
  }
} else if (mode === "stop" && !input.unreadable) {
  const result = await evaluateStop({ tool: "copilot", cwd: input.cwd, sessionId: input.sessionId });
  if (result.action === "block") {
    write({ decision: "block", reason: result.reason });
  } else if (result.action === "notice") {
    process.stderr.write(`${result.message}\n`);
  }
}

// sessionStart: offer the user's saved kits. Never fails the session: any error means no offer.
if (mode === "session" && !input.unreadable) {
  let offer;
  try {
    offer = kitOffer({ cwd: input.cwd });
  } catch {
    offer = undefined;
  }
  if (offer !== undefined) {
    write({ additionalContext: offer });
  }
}
