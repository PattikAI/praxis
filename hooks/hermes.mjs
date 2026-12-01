#!/usr/bin/env node
// praxis hooks for Nous Research Hermes Agent. Usage: `node hermes.mjs guard` (pre_tool_call) or
// `node hermes.mjs verify` (pre_verify, which runs at the end of a turn that edited code).
// Docs: https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks

import { evaluateStop } from "./lib/gate-core.mjs";
import { checkEdits, checkShell } from "./lib/guard-core.mjs";
import { logGuard } from "./lib/log.mjs";
import { readInput, unreadableReason, write } from "./lib/io.mjs";

const FILE_TOOLS = new Set(["write_file", "patch"]);
// Hermes stops a hook after 300 seconds, so all the checks together must finish well inside that.
const CHECK_TIMEOUT_MS = 280 * 1000;

function guard(input) {
  if (input.unreadable) {
    return unreadableReason(input);
  }
  if (input.tool_name === "terminal") {
    return checkShell(input.tool_input?.command, "posix");
  }
  return FILE_TOOLS.has(input.tool_name) ? checkEdits(input.tool_input, input.cwd) : undefined;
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
  logGuard("hermes", reason, input.cwd);
  if (reason !== undefined) {
    write({
      decision: "block",
      reason: `praxis guard: ${reason}. If the user explicitly asked for this, ask them to run it themselves.`,
    });
  }
} else if (mode === "verify" && !input.unreadable) {
  const result = await evaluateStop({
    tool: "hermes",
    cwd: input.cwd ?? input.extra?.cwd ?? process.cwd(),
    sessionId: input.session_id ?? input.extra?.session_id,
    timeoutMs: CHECK_TIMEOUT_MS,
  });
  if (result.action === "block") {
    write({ decision: "block", reason: result.reason });
  }
}
