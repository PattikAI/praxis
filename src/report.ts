import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import type { Context } from "./tools.ts";

/**
 * `praxis report`: a summary of what the hooks did, read from the local event log the hook scripts write
 * (hooks/lib/log.mjs). The log records categories, never commands or file contents, and never leaves the
 * machine.
 */

export interface Event {
  readonly time: string;
  readonly tool: string;
  readonly kind: "guard" | "gate";
  readonly outcome: string;
  readonly category?: string;
  readonly project?: string;
}

export interface Report {
  readonly since: string;
  readonly until: string;
  readonly events: number;
  readonly guard: { readonly denied: number; readonly byCategory: Record<string, number> };
  readonly gate: {
    readonly blocked: number;
    readonly recovered: number;
    readonly passed: number;
    readonly gaveUp: number;
    readonly untrustedChange: number;
  };
  readonly byTool: Record<string, number>;
  readonly byProject: Record<string, number>;
}

/** What each guard category means, in the words the report shows. */
export const CATEGORY_LABELS: Record<string, string> = {
  history: "rewriting shared history (force-push, history rewrites)",
  discard: "discarding uncommitted work (reset --hard, forced checkout)",
  delete: "recursive deletes of home, root or the working tree; remote branch deletes",
  verification: "skipping hooks or verification",
  signing: "turning off commit signing",
  trust: "an agent trying to approve the stop gate's checks",
  kits: "an agent trying to save, import, apply, remove or skip kits",
  uninstall: "an agent trying to uninstall praxis",
  state: "an agent touching praxis's own state",
  unreadable: "hook input the guard could not read",
  error: "commands the guard could not check",
  other: "other refusals",
};

export function logDir(ctx: Context): string {
  return join(ctx.stateDir, "log");
}

function isEvent(value: unknown): value is Event {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const event = value as Record<string, unknown>;
  return (
    typeof event.time === "string" &&
    typeof event.tool === "string" &&
    (event.kind === "guard" || event.kind === "gate") &&
    typeof event.outcome === "string"
  );
}

/** Read the current and the rotated log. Unreadable lines are skipped. */
export async function readEvents(ctx: Context): Promise<Event[]> {
  const events: Event[] = [];
  for (const file of ["events.1.jsonl", "events.jsonl"]) {
    let text: string;
    try {
      text = await readFile(join(logDir(ctx), file), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (line.trim() === "") {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(line);
        if (isEvent(parsed)) {
          events.push(parsed);
        }
      } catch {
        // A line cut short by a crash; skip it.
      }
    }
  }
  return events;
}

function tally(counts: Record<string, number>, key: string | undefined): void {
  const name = key ?? "unknown";
  counts[name] = (Object.hasOwn(counts, name) ? (counts[name] ?? 0) : 0) + 1;
}

/** A counter with no prototype, so a project named `constructor` or `__proto__` is counted like any other. */
function counter(): Record<string, number> {
  return Object.create(null) as Record<string, number>;
}

/** Summarise the events from the last `days` days. */
export function summarise(events: readonly Event[], days: number, now = new Date()): Report {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const recent = events.filter((event) => {
    const time = Date.parse(event.time);
    return !Number.isNaN(time) && time >= since.getTime() && time <= now.getTime();
  });
  const byCategory = counter();
  const byTool = counter();
  const byProject = counter();
  const gate = { blocked: 0, recovered: 0, passed: 0, gaveUp: 0, untrustedChange: 0 };
  let denied = 0;
  for (const event of recent) {
    tally(byTool, event.tool);
    if (event.project !== undefined) {
      tally(byProject, event.project);
    }
    if (event.kind === "guard") {
      denied += 1;
      tally(byCategory, event.category ?? "other");
    } else if (event.outcome === "blocked") {
      gate.blocked += 1;
    } else if (event.outcome === "recovered") {
      gate.recovered += 1;
    } else if (event.outcome === "passed") {
      gate.passed += 1;
    } else if (event.outcome === "gave-up") {
      gate.gaveUp += 1;
    } else if (event.outcome === "untrusted-change") {
      gate.untrustedChange += 1;
    }
  }
  return {
    since: since.toISOString(),
    until: now.toISOString(),
    events: recent.length,
    guard: { denied, byCategory },
    gate,
    byTool,
    byProject,
  };
}

export async function clearLog(ctx: Context): Promise<void> {
  await rm(logDir(ctx), { recursive: true, force: true });
}
