# Changelog

praxis has two version numbers. The **standard** (the core rules, skills and reviewer agents in `standard/`)
changes only when its rules do, and each change records the evidence behind it. The **installer** (the
`praxis` command and its hooks) follows [Semantic Versioning](https://semver.org/). Rule IDs such as `SEC-1`
are permanent: a withdrawn rule keeps its ID retired, and a reworded rule keeps its ID only if its meaning is
unchanged.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

First public release, planned as installer 0.1.0 with standard 1.0.0-draft.1.

### Standard 1.0.0-draft.1

- Added the core standard: 39 rules in seven sections (approach, engineering, security, verification,
  review, writing, conduct), each with its reason and a stable ID.
- Added nine skills: praxis-clarify, praxis-constraints, praxis-debug, praxis-dependencies, praxis-verify,
  praxis-review, praxis-security-review, praxis-writing and praxis-capture.
- Added two read-only reviewer agents: praxis-reviewer and praxis-security-reviewer.
- Added WRI-6, a diagram convention: Mermaid source kept in Markdown, one question per diagram, an action
  on every arrow, proposed behavior marked apart from implemented behavior, and a table for exact values.
  The praxis-writing skill carries the procedure. Evidence: GitHub and Obsidian document that they render
  `mermaid` code blocks, so the source stays editable and diffable where it is read. No evaluation covers
  this rule yet.
- Evidence: sources are listed in NOTICE. The first evaluation pilot shows the harness works but not yet that
  the standard changes outcomes; see the evaluations page before relying on it.

### Installer 0.1.0

#### Added

- `praxis plan`, `install`, `uninstall`, `doctor` and `trust` for Claude Code, OpenAI Codex, GitHub Copilot
  CLI, Cursor and Grok Build, OpenCode, Google Antigravity and Hermes Agent.
- Opt-in hooks: a guard that refuses destructive commands, a stop gate that keeps the agent working while a
  repository's trusted checks fail, and a session-start kit offer.
- Kits: `praxis kit list`, `show`, `save`, `import`, `apply`, `remove` and `skip`, with project
  recommendations in `.praxis/kits.json`.
- `praxis report`, a summary of what the guard and stop gate did, from a local log that records categories
  only. `PRAXIS_LOG_PROJECTS=0` leaves project names out and `PRAXIS_NO_LOG=1` turns the log off.
- A terminal interface that degrades to plain text when piped or when `NO_COLOR` is set.
- An evaluation suite in `evals/` with hidden graders and a validator for each grader.

#### Security

- Ownership tracking by SHA-256; files praxis did not write, or that you edited, are never overwritten
  without `--force`, which keeps a backup.
- Saving, applying, importing, removing and skipping kits, trusting checks and uninstalling need a person;
  the guard refuses agents that try to run them.
- Hooks run with the absolute path of the Node.js that installed them and read the praxis home they were
  installed into, so neither `PATH` nor `PRAXIS_HOME` has to reach the agent.
- `install --project` refuses an `AGENTS.md` or `CLAUDE.md` that is a symbolic link, except a `CLAUDE.md`
  linked to `AGENTS.md`.
- If a hook registration cannot be removed, uninstall keeps the hook scripts it still needs and exits with
  status 2, rather than leaving a registration that points at nothing.
- The stop gate gives all checks one time limit, inside the tool's own hook timeout, and on Linux and macOS
  stops a timed-out check's whole process group.
- Releases are not signed yet. Signed tags and npm provenance, published from GitLab CI, are planned.
