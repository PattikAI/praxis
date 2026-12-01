#!/usr/bin/env node
// praxis hooks for Cursor / Grok Build. Usage: `node cursor.mjs shell` (beforeShellExecution),
// `node cursor.mjs tool` (preToolUse for Write and Delete) or `node cursor.mjs stop` (stop).
// Docs: https://docs.grok.com/build/agents-window/hooks. Every reply is explicit JSON, because Cursor treats a
// successful exit with no valid JSON as a block.

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { kitOffer } from "./lib/kits-core.mjs";
import { logGuard } from "./lib/log.mjs";
import { readInput, unreadableReason, write } from "./lib/io.mjs";

// The desktop app runs agent commands in PowerShell on Windows.
const dialect = process.platform === "win32" ? "powershell" : "posix";

function decide(reason) {
  if (reason === undefined) {
    write({ permission: "allow" });
    return;
  }
  const message = `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`;
  write({ permission: "deny", user_message: message, agent_message: message });
}

function guard(input, mode) {
  if (input.unreadable) {
    return unreadableReason(input);
  }
  const cwd = input.cwd ?? input.tool_input?.working_directory ?? input.workspace_roots?.[0];
  if (mode === "shell") {
    return checkShell(input.command, dialect);
  }
  return input.tool_name === "Shell"
    ? checkShell(input.tool_input?.command, dialect)
    : checkEdits(input.tool_input, cwd);
}

const input = await readInput();
const mode = process.argv[2];

if (mode === "shell" || mode === "tool") {
  let reason;
  try {
    reason = guard(input, mode);
  } catch (error) {
    reason = `the guard failed (${error.message}), so the action is refused`;
  }
  logGuard("cursor", reason, input.workspace_roots?.[0]);
  decide(reason);
} else if (mode === "stop") {
  const result = input.unreadable
    ? { action: "allow" }
    : await evaluateStop({
        tool: "cursor",
        cwd: input.workspace_roots?.[0] ?? process.cwd(),
        sessionId: input.conversation_id,
      });
  write(result.action === "block" ? { followup_message: result.reason } : {});
}

// sessionStart: offer the user's saved kits. Never fails the session: any error means no offer.
if (mode === "session" && !input.unreadable) {
  let offer;
  try {
    offer = kitOffer({ cwd: input.workspace_roots?.[0] ?? input.cwd });
  } catch {
    offer = undefined;
  }
  if (offer !== undefined) {
    write({ additional_context: offer });
  }
}
