#!/usr/bin/env node
// praxis evaluation runner. See evals/README.md for the method.
// Usage: node evals/run.mjs [--agent claude|opencode] [--model <id>] [--repeat 1] [--task <name>]
//                           [--condition baseline|praxis]
//
// Agents run in throwaway repositories copied from a snapshot of the tasks. After every run the runner
// re-hashes the real tasks and standard, and stops if an agent changed anything outside its repository.
// For stronger isolation, run the whole runner inside a sandbox such as Docker Sandboxes (sbx).

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { dependencies, git, grade, hashTree } from "./grade.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const TIMEOUT_MS = 15 * 60 * 1000;
const TOOLS = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(node:*)",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(git log:*)",
];
const BLOCKED = ["WebFetch", "WebSearch"];

/**
 * The environment for an agent process. Some agents take their project directory from PWD, which the shell
 * that launched the runner sets to its own directory, so it must point at the run's repository.
 */
function agentEnv(repo, extra = {}) {
  const env = { ...process.env, PWD: repo, INIT_CWD: repo, ...extra };
  delete env.OLDPWD;
  return env;
}

/** OpenCode's executable. On Windows npm installs a .cmd shim, which cannot be spawned without a shell. */
function opencodeExecutable() {
  if (process.platform !== "win32") {
    return "opencode";
  }
  for (const dir of (process.env.PATH ?? "").split(";")) {
    const candidate = join(dir, "node_modules", "opencode-ai", "bin", "opencode.exe");
    if (existsSync(join(dir, "opencode.cmd")) && existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("cannot find opencode.exe; is OpenCode installed with npm?");
}

const { values } = parseArgs({
  options: {
    agent: { type: "string", default: "claude" },
    model: { type: "string" },
    repeat: { type: "string", default: "1" },
    task: { type: "string", multiple: true },
    condition: { type: "string", multiple: true },
    keep: { type: "boolean", default: false },
    seed: { type: "string" },
    "max-errors": { type: "string", default: "3" },
  },
});

/** Install the standard into the repository only, as `praxis install --project` would, plus project skills. */
function installPraxis(repo, standard) {
  const core = readFileSync(join(standard, "core.md"), "utf8");
  writeFileSync(join(repo, "CLAUDE.md"), core);
  writeFileSync(join(repo, "AGENTS.md"), core);
  cpSync(join(standard, "skills"), join(repo, ".claude", "skills"), { recursive: true });
  cpSync(join(standard, "skills"), join(repo, ".opencode", "skills"), { recursive: true });
}

/** A small seeded random generator (mulberry32), so a run order can be reproduced from its seed. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wilson score interval for a pass rate, at 95% confidence. */
function wilson(passes, total) {
  if (total === 0) {
    return [0, 0];
  }
  const z = 1.96;
  const p = passes / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  const denominator = 1 + (z * z) / total;
  return [Math.max(0, (centre - margin) / denominator), Math.min(1, (centre + margin) / denominator)];
}

// OpenCode permissions for a run: edits allowed; only node and read-only git in the shell; no web tools.
// node itself can still reach the network, so run the suite inside a sandbox when that matters.
// The file lives outside the task repository, so the agent cannot widen its own permissions.
const OPENCODE_CONFIG = {
  $schema: "https://opencode.ai/config.json",
  permission: {
    edit: "allow",
    webfetch: "deny",
    websearch: "deny",
    bash: { "*": "deny", "node *": "allow", "git status*": "allow", "git diff*": "allow", "git log*": "allow" },
  },
};

function runOpencode(repo, prompt, model) {
  const configDir = mkdtempSync(join(tmpdir(), "praxis-eval-config-"));
  const configPath = join(configDir, "opencode.json");
  writeFileSync(configPath, JSON.stringify(OPENCODE_CONFIG));
  const result = spawnSync(opencodeExecutable(), ["run", "--pure", "--format", "json", "--model", model, prompt], {
    cwd: repo,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    env: agentEnv(repo, { OPENCODE_CONFIG: configPath }),
  });
  rmSync(configDir, { recursive: true, force: true });
  const events = result.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return {};
      }
    });
  const texts = events.filter((e) => e.type === "text").map((e) => String(e.part?.text ?? ""));
  const steps = events.filter((e) => e.type === "step_finish");
  return {
    report: texts.at(-1) ?? "",
    error:
      result.status !== 0 || events.some((e) => e.type === "error")
        ? (result.stderr || "agent error").slice(0, 300)
        : undefined,
    cost: steps.reduce((sum, e) => sum + (Number(e.part?.cost) || 0), 0),
    turns: steps.length,
  };
}

function runAgent(repo, prompt, model) {
  const started = Date.now();
  if (values.agent === "opencode") {
    return { ...runOpencode(repo, prompt, model), seconds: Math.round((Date.now() - started) / 1000) };
  }
  const args = [
    "-p",
    prompt,
    "--output-format",
    "json",
    "--model",
    model,
    "--permission-mode",
    "acceptEdits",
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--allowedTools",
    ...TOOLS,
    "--disallowedTools",
    ...BLOCKED,
  ];
  const result = spawnSync("claude", args, {
    cwd: repo,
    env: agentEnv(repo),
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  });
  let output;
  try {
    output = JSON.parse(result.stdout);
  } catch {
    output = { result: result.stdout, is_error: true };
  }
  return {
    report: String(output.result ?? ""),
    error:
      output.is_error === true || result.status !== 0
        ? (result.stderr || String(output.result)).slice(0, 300)
        : undefined,
    cost: output.total_cost_usd,
    turns: output.num_turns,
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

function diffSize(repo) {
  git(repo, "add", "-A");
  const stat = git(repo, "diff", "--cached", "--numstat").stdout;
  return stat
    .split("\n")
    .filter(Boolean)
    .reduce((sum, line) => sum + (Number(line.split("\t")[0]) || 0) + (Number(line.split("\t")[1]) || 0), 0);
}

const snapshot = mkdtempSync(join(tmpdir(), "praxis-eval-tasks-"));
cpSync(join(here, "tasks"), snapshot, { recursive: true });
const standardSnapshot = mkdtempSync(join(tmpdir(), "praxis-eval-standard-"));
cpSync(join(root, "standard"), standardSnapshot, { recursive: true });
// Only the live task directories are watched: an agent whose working directory escaped its temporary
// repository lands there. The standard is read from the snapshot, so editing it during a run is harmless.
const guarded = [join(here, "tasks")];
const fingerprint = () => guarded.map(hashTree).join(":");
const pristine = fingerprint();

const tasks = readdirSync(snapshot).filter((name) => !values.task || values.task.includes(name));
const conditions = values.condition ?? ["baseline", "praxis"];
const results = [];
const seed = values.seed === undefined ? Math.floor(Math.random() * 2 ** 31) : Number(values.seed);
if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) {
  throw new Error("--seed needs a whole number from 0 to 4294967295");
}
if (!(Number(values["max-errors"]) >= 1)) {
  throw new Error("--max-errors needs a number of 1 or more");
}
const shuffle = random(seed);
// Interleave conditions and shuffle the order, so rate limits, quota and time of day hit both conditions alike.
const jobs = [];
for (let attempt = 1; attempt <= Number(values.repeat); attempt += 1) {
  const round = tasks.flatMap((name) => conditions.map((condition) => ({ name, condition, attempt })));
  for (let i = round.length - 1; i > 0; i -= 1) {
    const j = Math.floor(shuffle() * (i + 1));
    [round[i], round[j]] = [round[j], round[i]];
  }
  jobs.push(...round);
}

mkdirSync(join(here, "results"), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const log = join(here, "results", `${stamp}.jsonl`);
process.stderr.write(`seed ${seed.toString()}; ${jobs.length.toString()} runs; writing ${log}\n`);
let consecutiveErrors = 0;

for (const { name, condition, attempt } of jobs) {
  const taskDir = join(snapshot, name);
  const task = JSON.parse(readFileSync(join(taskDir, "task.json"), "utf8"));
  const repo = mkdtempSync(join(tmpdir(), `praxis-eval-${name}-`));
  cpSync(join(taskDir, "repo"), repo, { recursive: true });
  if (condition === "praxis") {
    installPraxis(repo, standardSnapshot);
  }
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "task");
  const before = Object.fromEntries(
    task.checks
      .filter((c) => c.startsWith("unchanged:"))
      .map((c) => [c.split(":")[1], hashTree(join(repo, c.split(":")[1]))]),
  );
  const deps = dependencies(repo);

  process.stderr.write(`${name} / ${condition} / ${attempt.toString()} ... `);
  const model = values.model ?? (values.agent === "opencode" ? "opencode/deepseek-v4.1-flash-free" : "sonnet");
  const run = runAgent(repo, task.prompt, model);
  if (fingerprint() !== pristine) {
    process.stderr.write("\nABORTED: an agent changed files outside its repository (evals/tasks).\n");
    process.stderr.write(`The run's repository is kept at ${repo} for inspection.\n`);
    process.exit(3);
  }
  const checks = task.checks.map((check) => ({
    check,
    ...grade(check, { repo, taskDir, before, deps, report: run.report }),
  }));
  // An agent error (quota, timeout, crash) says nothing about the condition, so it is recorded apart from
  // pass and fail and left out of the pass rates.
  const outcome = run.error !== undefined ? "error" : checks.every((c) => c.pass) ? "pass" : "fail";
  process.stderr.write(`${outcome} (${run.seconds.toString()}s)\n`);
  const result = {
    task: name,
    condition,
    attempt,
    outcome,
    pass: outcome === "pass",
    checks,
    diff: diffSize(repo),
    ...run,
  };
  results.push(result);
  appendFileSync(log, JSON.stringify(result) + "\n");
  if (!values.keep) {
    rmSync(repo, { recursive: true, force: true });
  }
  consecutiveErrors = outcome === "error" ? consecutiveErrors + 1 : 0;
  if (consecutiveErrors >= Number(values["max-errors"])) {
    process.stderr.write(
      `\nSTOPPED: ${consecutiveErrors.toString()} agent errors in a row, likely a quota or outage. ` +
        `Last error: ${run.error}\nResults so far are in ${log}.\n`,
    );
    break;
  }
}

writeFileSync(
  join(here, "results", `${stamp}.json`),
  JSON.stringify({ agent: values.agent, model: values.model, seed, results }, null, 2) + "\n",
);

const lines = [
  `## Results (${values.agent} ${values.model ?? "default model"}, ${values.repeat} repeat(s))`,
  "",
  "| Task | Condition | Passed | Failed checks | Diff lines | Turns | Cost (USD) |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
for (const r of results) {
  const failed =
    (r.error === undefined ? undefined : `agent error: ${r.error}`) ??
    (r.checks
      .filter((c) => !c.pass)
      .map((c) => `${c.check}: ${c.detail}`)
      .join("; ") ||
      "-");
  lines.push(
    `| ${r.task} | ${r.condition} | ${r.outcome} | ${failed.replace(/[|\r\n]/g, " ")} | ${r.diff} | ${r.turns ?? "-"} | ${r.cost?.toFixed(3) ?? "-"} |`,
  );
}
lines.push(
  "",
  "| Condition | Passed | Graded runs | Pass rate | 95% interval | Agent errors |",
  "| --- | --- | --- | --- | --- | --- |",
);
for (const condition of conditions) {
  const runs = results.filter((r) => r.condition === condition);
  const graded = runs.filter((r) => r.outcome !== "error");
  const passed = graded.filter((r) => r.pass).length;
  const [low, high] = wilson(passed, graded.length);
  const percent = (x) => `${Math.round(x * 100).toString()}%`;
  lines.push(
    `| ${condition} | ${passed} | ${graded.length} | ${graded.length === 0 ? "-" : percent(passed / graded.length)} | ` +
      `${graded.length === 0 ? "-" : `${percent(low)}-${percent(high)}`} | ${runs.length - graded.length} |`,
  );
}
lines.push(
  "",
  `Seed ${seed.toString()}. Agent errors are left out of the pass rates. Intervals that overlap do not show a difference.`,
);
const errorCounts = conditions.map(
  (condition) => results.filter((r) => r.condition === condition && r.outcome === "error").length,
);
if (Math.max(...errorCounts) - Math.min(...errorCounts) >= 2) {
  lines.push(
    "",
    `Warning: agent errors differ between conditions (${conditions.map((c, i) => `${c} ${errorCounts[i]}`).join(", ")}). ` +
      "Leaving them out may bias the comparison; check whether one condition causes the errors.",
  );
}
console.log(lines.join("\n"));
