#!/usr/bin/env node
// praxis hooks for OpenAI Codex. Usage: `node codex.mjs guard` (PreToolUse) or `node codex.mjs stop` (Stop).
// Docs: https://learn.chatgpt.com/docs/hooks.md. Codex reports shell commands as tool "Bash" and file edits as
// "apply_patch", whose tool_input.command holds the patch text.

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { kitOffer } from "./lib/kits-core.mjs";
import { logGuard } from "./lib/log.mjs";
import { readInput, unreadableReason, write } from "./lib/io.mjs";

const dialect = process.platform === "win32" ? "powershell" : "posix";

function guard(input) {
  if (input.unreadable) {
    return unreadableReason(input);
  }
  if (input.tool_name === "Bash") {
    return checkShell(input.tool_input?.command, dialect);
  }
  if (input.tool_name === "apply_patch") {
    return checkEdits(input.tool_input, input.cwd);
  }
  return undefined;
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
  logGuard("codex", reason, input.cwd);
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
  const result = await evaluateStop({ tool: "codex", cwd: input.cwd, sessionId: input.session_id });
  if (result.action === "block") {
    write({ decision: "block", reason: result.reason });
  } else if (result.action === "notice") {
    process.stderr.write(`${result.message}\n`);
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
