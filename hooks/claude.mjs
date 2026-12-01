#!/usr/bin/env node
// praxis hooks for Claude Code. Usage: `node claude.mjs guard` (PreToolUse) or `node claude.mjs stop` (Stop).
// Docs: https://code.claude.com/docs/en/hooks

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { kitOffer } from "./lib/kits-core.mjs";
import { logGuard } from "./lib/log.mjs";
import { readInput, unreadableReason, write } from "./lib/io.mjs";

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

function guard(input) {
  if (input.unreadable) {
    return unreadableReason(input);
  }
  switch (input.tool_name) {
    case "Bash":
      return checkShell(input.tool_input?.command, "posix");
    case "PowerShell":
      return checkShell(input.tool_input?.command, "powershell");
    default:
      return FILE_TOOLS.has(input.tool_name) ? checkEdits(input.tool_input, input.cwd) : undefined;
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
  logGuard("claude", reason, input.cwd);
  if (reason !== undefined) {
    write({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`,
      },
    });
  }
} else if (mode === "stop" && !input.unreadable) {
  const result = await evaluateStop({ tool: "claude", cwd: input.cwd, sessionId: input.session_id });
  if (result.action === "block") {
    write({ decision: "block", reason: result.reason });
  } else if (result.action === "notice") {
    write({ systemMessage: result.message });
  }
}

// SessionStart: offer the user's saved kits. Never fails the session: any error means no offer.
if (mode === "session" && !input.unreadable) {
  let offer;
  try {
    offer = kitOffer({ cwd: input.cwd });
  } catch {
    offer = undefined;
  }
  if (offer !== undefined) {
    write({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: offer } });
  }
}
