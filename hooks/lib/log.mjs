// A local record of what the hooks did, for `praxis report`. One JSON object per line in
// <praxis home>/log/events.jsonl. It stays on this machine and records categories only: never the command, the
// file contents or the check output, which can hold secrets. Set PRAXIS_NO_LOG=1 to turn it off.
// Logging never changes a hook's decision: any failure here is ignored.

import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { defaultStateDir } from "./home.mjs";

const MAX_BYTES = 512 * 1024;

/** A short category for a guard refusal, derived from its reason. */
export function category(reason) {
  const text = String(reason ?? "").toLowerCase();
  const rules = [
    ["unreadable", /could not read its input/],
    ["error", /the guard (?:failed|could not check)/],
    ["trust", /trust commands for the praxis stop gate/],
    ["kits", /praxis kits/],
    ["uninstall", /uninstall praxis/],
    ["state", /praxis's own state/],
    ["history", /force-push|history/],
    ["signing", /signing/],
    ["verification", /bypasses the repository's hooks/],
    ["discard", /discards/],
    ["delete", /deletes/],
  ];
  return rules.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";
}

/**
 * Append one event. `project` is reduced to its directory name; PRAXIS_LOG_PROJECTS=0 leaves it out entirely.
 * The log is readable only by its owner where the platform supports file modes.
 */
export function logEvent(event, stateDir) {
  if (process.env.PRAXIS_NO_LOG === "1") {
    return;
  }
  try {
    const dir = join(stateDir ?? defaultStateDir(), "log");
    const path = join(dir, "events.jsonl");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      if (statSync(path).size > MAX_BYTES) {
        renameSync(path, join(dir, "events.1.jsonl"));
      }
    } catch {
      // No log yet, or another hook rotated it first; either way, append below.
    }
    const record = {
      time: new Date().toISOString(),
      tool: event.tool,
      kind: event.kind,
      outcome: event.outcome,
      ...(event.category === undefined ? {} : { category: event.category }),
      ...(typeof event.project === "string" && event.project !== "" && process.env.PRAXIS_LOG_PROJECTS !== "0"
        ? { project: basename(event.project) }
        : {}),
    };
    appendFileSync(path, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  } catch {
    // The log is a convenience; a hook must never fail because of it.
  }
}

/** Record a guard decision. Only refusals are logged; allowed actions are the normal case. */
export function logGuard(tool, reason, project) {
  try {
    if (reason !== undefined) {
      logEvent({ tool, kind: "guard", outcome: "denied", category: category(reason), project });
    }
  } catch {
    // Never let the log affect the guard's decision.
  }
}
