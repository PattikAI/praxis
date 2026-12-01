#!/usr/bin/env node
// praxis hooks for Google Antigravity. Usage: `node antigravity.mjs guard` (PreToolUse) or
// `node antigravity.mjs stop` (Stop). Docs: https://antigravity.google/docs/hooks
// Shell commands arrive as tool "run_command" with args.CommandLine; file writes as "write_to_file",
// "replace_file_content" and "multi_replace_file_content" with args.TargetFile.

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
  const call = input.toolCall ?? {};
  const callArgs = call.args ?? {};
  if (call.name === "run_command") {
    return checkShell(callArgs.CommandLine, dialect);
  }
  return checkEdits(callArgs, callArgs.Cwd ?? input.workspacePaths?.[0]);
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
  logGuard("antigravity", reason, input.cwd || input.workspacePaths?.[0]);
  if (reason !== undefined) {
    write({
      decision: "deny",
      reason: `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`,
    });
  }
} else if (mode === "stop" && !input.unreadable) {
  const result = await evaluateStop({
    tool: "antigravity",
    cwd: input.workspacePaths?.[0],
    sessionId: input.conversationId,
  });
  if (result.action === "block") {
    write({ decision: "continue", reason: result.reason });
  }
}

// SessionStart: offer the user's saved kits. Never fails the session: any error means no offer.
if (mode === "session" && !input.unreadable) {
  let offer;
  try {
    offer = kitOffer({ cwd: input.cwd || input.workspacePaths?.[0] });
  } catch {
    offer = undefined;
  }
  if (offer !== undefined) {
    write({ injectSteps: [{ systemMessage: { systemMessage: offer } }] });
  }
}
