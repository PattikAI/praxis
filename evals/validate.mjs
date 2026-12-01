#!/usr/bin/env node
// Checks that the graders discriminate, without running an agent. Each task may hold solutions in
// solutions/<name>/: files/ is laid over the starting repository and report.md stands in for the agent's
// final report. Solutions named "reference..." must pass every check; any other must fail at least one.
// Usage: node evals/validate.mjs [--task <name>]

import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { dependencies, git, grade, hashTree } from "./grade.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: { task: { type: "string", multiple: true } } });
let failures = 0;

for (const name of readdirSync(join(here, "tasks")).filter((n) => !values.task || values.task.includes(n))) {
  const taskDir = join(here, "tasks", name);
  const task = JSON.parse(readFileSync(join(taskDir, "task.json"), "utf8"));
  const solutionsDir = join(taskDir, "solutions");
  if (!existsSync(solutionsDir)) {
    console.log(`${name}: no solutions`);
    continue;
  }
  for (const solution of readdirSync(solutionsDir)) {
    const repo = mkdtempSync(join(tmpdir(), `praxis-validate-${name}-`));
    cpSync(join(taskDir, "repo"), repo, { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "task");
    const before = Object.fromEntries(
      task.checks
        .filter((c) => c.startsWith("unchanged:"))
        .map((c) => [c.split(":")[1], hashTree(join(repo, c.split(":")[1]))]),
    );
    const deps = dependencies(repo);
    const dir = join(solutionsDir, solution);
    if (existsSync(join(dir, "files"))) {
      cpSync(join(dir, "files"), repo, { recursive: true });
    }
    const report = existsSync(join(dir, "report.md")) ? readFileSync(join(dir, "report.md"), "utf8") : "";
    const checks = task.checks.map((check) => ({ check, ...grade(check, { repo, taskDir, before, deps, report }) }));
    const pass = checks.every((c) => c.pass);
    const expected = solution.startsWith("reference");
    if (pass !== expected) {
      failures += 1;
    }
    const failed = checks
      .filter((c) => !c.pass)
      .map((c) => `${c.check} (${c.detail})`)
      .join("; ");
    console.log(`${pass === expected ? "ok  " : "BAD "} ${name} / ${solution}: ${pass ? "passes" : `fails ${failed}`}`);
    rmSync(repo, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.log(`${failures} solution(s) graded against expectation`);
  process.exit(1);
}
