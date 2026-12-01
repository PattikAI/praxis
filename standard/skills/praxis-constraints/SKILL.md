---
name: praxis-constraints
description: Use when setting up or tightening a project's quality bar, or when choosing which checks to run while working. Detects existing tooling, records the project's constraints, runs each check at the point where it is cheap enough, and refuses to let the bar be lowered quietly.
---

# Constraints and the quality bar

A quality bar only holds if checks run at the right moment and nobody lowers it to get a green
result. This skill makes the bar explicit and protects it.

## When to use

- Starting work in a repository for the first time, or when it has no recorded quality requirements.
- Deciding which checks to run during a task.
- Any change that touches test configuration, lint rules, coverage thresholds or CI.

## When not to use

- Pure documentation or conversation with no code change.

## Process

1. **Detect before asking.** Find the formatter, linter, type checker, test runner, coverage tool,
   security scanners and CI configuration that already exist. Ask the user only about requirements the
   repository does not express, and offer a default for each.
2. **Record the constraints.** If the project keeps a constraints or contributing file, follow it. If
   none exists and the user wants one, write a short list: the floor that always applies (formatting,
   types, tests pass, no new warnings) and any targets such as coverage or performance budgets, each
   with its reason.
3. **Place each check by cost.**
    - While editing: formatting and type checks on changed files, seconds each.
    - At the end of a task: the tests covering the change, under a couple of minutes.
    - Before handing off for review: the full suite, security and dependency scans.
    - At release: whatever CI runs.
4. **Scope checks to the change.** Run the checks relevant to what changed first; run everything before
   declaring the work ready.
5. **Ratchet, do not regress.** When there is no explicit target, the current level is the floor:
   coverage, warning counts and benchmark results may improve or hold, not degrade.
6. **Guard the bar.** Treat these as changes needing explicit user approval and a stated reason:
   lowered thresholds, skipped or deleted tests, new suppression comments, broadened lint exclusions,
   stubbed-out code paths and new ignore entries. Tightening can happen quietly; loosening must be loud.

## Red flags

- A check made to pass by editing the check rather than the code.
- `skip`, `xfail`, `# noqa`, `@ts-ignore`, `eslint-disable` or `#[allow]` added without a reason in the
  same line.
- Coverage or a threshold edited in the same change that needed it.
- Running only the fast checks and reporting the work as ready.

## Verification

- Report which checks ran, at which tier, and their results.
- Any loosening of the bar appears in the report with its reason and the user's approval.
