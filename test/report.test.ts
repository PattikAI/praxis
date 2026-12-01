import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { readChecks, trustRepository } from "../src/hooks.ts";
import { type Event, readEvents, summarise } from "../src/report.ts";
import type { Context } from "../src/tools.ts";
import { packageRoot } from "./root.ts";

const root = packageRoot(import.meta.dirname);
const scratch: string[] = [];

after(async () => {
  await Promise.all(scratch.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "praxis-report-"));
  scratch.push(dir);
  return dir;
}

function guard(command: string, cwd: string, env: Record<string, string>): void {
  const result = spawnSync(process.execPath, [join(root, "hooks", "claude.mjs"), "guard"], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
}

describe("praxis report", () => {
  it("logs guard refusals by category, never the command, and nothing for allowed commands", async () => {
    const dir = await tempDir();
    const stateDir = join(dir, "state");
    const ctx: Context = { home: dir, env: {}, packageRoot: root, stateDir };
    guard("git push --force origin main", join(dir, "app"), { PRAXIS_HOME: stateDir });
    guard("git reset --hard", join(dir, "app"), { PRAXIS_HOME: stateDir });
    guard("npm test", join(dir, "app"), { PRAXIS_HOME: stateDir });
    guard("praxis uninstall", join(dir, "app"), { PRAXIS_HOME: stateDir });
    const raw = await readFile(join(stateDir, "log", "events.jsonl"), "utf8");
    assert.doesNotMatch(raw, /push|reset/);
    const events = await readEvents(ctx);
    assert.deepEqual(
      events.map((event) => event.category),
      ["history", "discard", "uninstall"],
    );
    assert.equal(events[0]?.project, "app");
  });

  it("writes nothing when PRAXIS_NO_LOG is set", async () => {
    const dir = await tempDir();
    const stateDir = join(dir, "state");
    guard("git push --force", dir, { PRAXIS_HOME: stateDir, PRAXIS_NO_LOG: "1" });
    await assert.rejects(readFile(join(stateDir, "log", "events.jsonl")), { code: "ENOENT" });
  });

  it("records stop-gate blocks and recoveries", async () => {
    const dir = await tempDir();
    const stateDir = join(dir, "state");
    const repo = join(dir, "repo");
    await mkdir(join(repo, ".praxis"), { recursive: true });
    const flag = join(repo, "ok");
    const check = `"${process.execPath}" -e "process.exit(require('fs').existsSync('ok') ? 0 : 1)"`;
    await writeFile(join(repo, ".praxis", "checks.json"), JSON.stringify({ commands: [check] }));
    const ctx: Context = { home: dir, env: {}, packageRoot: root, stateDir };
    await trustRepository(ctx, await readChecks(repo), () => Promise.resolve(true));
    const { evaluateStop } = (await import(pathToFileURL(join(root, "hooks", "lib", "gate-core.mjs")).href)) as {
      evaluateStop: (input: object) => Promise<{ action: string }>;
    };
    assert.equal((await evaluateStop({ tool: "codex", cwd: repo, sessionId: "s", stateDir })).action, "block");
    await writeFile(flag, "");
    assert.equal((await evaluateStop({ tool: "codex", cwd: repo, sessionId: "s", stateDir })).action, "allow");
    const summary = summarise(await readEvents(ctx), 1);
    assert.equal(summary.gate.blocked, 1);
    assert.equal(summary.gate.recovered, 1);
    assert.deepEqual(Object.entries(summary.byTool), [["codex", 2]]);
  });

  it("summarises only the requested period and skips malformed lines", async () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const events: Event[] = [
      { time: "2026-11-30T12:00:00Z", tool: "claude", kind: "guard", outcome: "denied", category: "history" },
      { time: "2026-11-01T12:00:00Z", tool: "claude", kind: "guard", outcome: "denied", category: "delete" },
      { time: "2026-11-30T13:00:00Z", tool: "cursor", kind: "gate", outcome: "gave-up" },
    ];
    const summary = summarise(events, 7, now);
    assert.equal(summary.events, 2);
    assert.deepEqual(Object.entries(summary.guard.byCategory), [["history", 1]]);
    assert.equal(summary.gate.gaveUp, 1);

    const dir = await tempDir();
    await mkdir(join(dir, "log"), { recursive: true });
    await writeFile(join(dir, "log", "events.jsonl"), `{"time":"x"\nnot json\n${JSON.stringify(events[0])}\n`);
    const read = await readEvents({ home: dir, env: {}, packageRoot: root, stateDir: dir });
    assert.equal(read.length, 1);
  });
});

describe("report counters", () => {
  it("counts projects named like object properties", () => {
    const events: Event[] = ["__proto__", "constructor", "toString"].map((project) => ({
      time: "2026-11-30T12:00:00Z",
      tool: "claude",
      kind: "guard",
      outcome: "denied",
      category: "history",
      project,
    }));
    const summary = summarise(events, 7, new Date("2026-12-01T00:00:00Z"));
    assert.deepEqual(Object.entries(summary.byProject).sort(), [
      ["__proto__", 1],
      ["constructor", 1],
      ["toString", 1],
    ]);
  });
});
