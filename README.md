# praxis

[![check](https://codeberg.org/pattik/praxis/badges/workflows/check.yml/badge.svg)](https://codeberg.org/pattik/praxis/actions?workflow=check.yml)
[![npm](https://img.shields.io/npm/v/@pattik/praxis)](https://www.npmjs.com/package/@pattik/praxis)
[![standard](https://img.shields.io/badge/standard-1.0.0--draft.1-informational)](https://codeberg.org/pattik/praxis/src/branch/main/standard/core.md)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](https://codeberg.org/pattik/praxis/src/branch/main/LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520.12-339933)](https://codeberg.org/pattik/praxis/src/branch/main/package.json)
[![stars](https://codeberg.org/pattik/praxis/badges/stars.svg)](https://codeberg.org/pattik/praxis)
[![open issues](https://codeberg.org/pattik/praxis/badges/issues/open.svg)](https://codeberg.org/pattik/praxis/issues)

**[Rules](https://codeberg.org/pattik/praxis/src/branch/main/standard/core.md)** · **[Roadmap](https://codeberg.org/pattik/praxis/src/branch/main/ROADMAP.md)** · **[Changelog](https://codeberg.org/pattik/praxis/src/branch/main/CHANGELOG.md)** ·
**[Contributing](https://codeberg.org/pattik/praxis/src/branch/main/CONTRIBUTING.md)** · **[Security](https://codeberg.org/pattik/praxis/src/branch/main/SECURITY.md)** · **[Issues](https://codeberg.org/pattik/praxis/issues)**

> **Status: pre-release.** The installer, hooks and kits are tested on Windows and Linux. Hands-on testing in each
> agent tool and the first evaluation with enough runs to show an effect are still to come; see the
> [roadmap](https://codeberg.org/pattik/praxis/src/branch/main/ROADMAP.md). Until then, treat praxis as a careful default, not a measured result.

A standard of practice for AI coding agents. One short set of rules, nine skills and two reviewer
agents that make any model work the way production teams at large platform vendors, research
infrastructure, security companies and long-lived open source projects expect: understand first, change
little, handle every error, treat external content as untrusted, prove the work, get it independently
reviewed, and write clearly.

It is model-agnostic and installs into Claude Code, OpenAI Codex, GitHub Copilot CLI, OpenCode,
Cursor / Grok Build, Google Antigravity and Nous Research Hermes Agent.

```console
npx @pattik/praxis@0.1.0 plan       # preview every file it would touch
npx @pattik/praxis@0.1.0 install    # install for the agent tools found on this machine
npx @pattik/praxis@0.1.0 doctor     # check the installation
```

## What gets installed

| Piece           | What it is                                                                                                                                                                    | Where                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Core standard   | 38 rules with stable IDs, such as `SEC-1`, in tagged sections: `<approach>`, `<engineering>`, `<security>`, `<verification>`, `<review>`, `<writing>`, `<conduct>`            | A managed block in each tool's user instruction file, next to your own content      |
| Skills          | `praxis-clarify`, `praxis-constraints`, `praxis-debug`, `praxis-verify`, `praxis-review`, `praxis-security-review`, `praxis-dependencies`, `praxis-writing`, `praxis-capture` | Each tool's skills directory, in the [Agent Skills](https://agentskills.io/) format |
| Reviewer agents | `praxis-reviewer` and `praxis-security-reviewer`, read-only, in each tool's own format                                                                                        | Each tool's agents directory                                                        |
| Hooks (opt-in)  | A guard that refuses destructive commands, a stop gate that keeps the agent working until a repository's checks pass, and a session-start kit offer                           | Every supported tool                                                                |

The core is always loaded, so it is kept short. The skills load only when a task needs them.

## Usage

```console
praxis plan [--tools claude,codex] [--project <dir>] [--hooks]
praxis install [--tools <list>] [--reviewer-model claude=opus] [--hooks] [--force]
praxis install --project .        # put the standard in this repository's AGENTS.md instead
praxis doctor
praxis trust [dir]                # let the stop gate run <dir>/.praxis/checks.json
praxis uninstall
praxis kit list | show <name> | save <draft> | import <dir> | apply <name> | remove <name> | skip
praxis report [--days 7] [--json]  # what the guard and stop gate did
```

- `--tools` defaults to the tools whose configuration directory exists. Valid names: `claude`, `codex`,
  `copilot`, `opencode`, `cursor`, `antigravity`, `hermes`.
- `--reviewer-model <tool>=<model>` pins that tool's reviewer agents to a different model from the one
  you write code with, for an independent second opinion, for example `claude=opus` or
  `opencode=<provider>/<model>`.
- `--force` replaces files praxis does not own, keeping each original as `<file>.praxis-backup`.
- Set `PRAXIS_HOME` to move praxis's own state from `~/.praxis`. `CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
  `COPILOT_HOME`, `XDG_CONFIG_HOME` and `HERMES_HOME` are honored. `PRAXIS_NO_LOG=1` turns off the
  local log that `praxis report` reads.

### Hooks

`--hooks` registers these hooks with every selected tool that supports them:

- **The guard** refuses destructive commands: force-pushes, `reset --hard`, recursive deletes of home or
  root, skipped verification, disabled signing. It reads commands the way the tool's own shell would.
- **The stop gate** keeps the agent working while a repository's trusted checks fail.
- **The kit offer** tells the agent at the start of a session which of your kits are not in the project yet,
  so it can ask whether you want them. See [Kits](#kits).

| Tool                | Registered in                             | Before you rely on it                                                         |
| ------------------- | ----------------------------------------- | ----------------------------------------------------------------------------- |
| Claude Code         | `~/.claude/settings.json`                 | Nothing further                                                               |
| OpenAI Codex        | `~/.codex/hooks.json`                     | Trust the new hooks with `/hooks` in Codex; changed hooks need trusting again |
| GitHub Copilot CLI  | `~/.copilot/hooks/praxis.json`            | Nothing further                                                               |
| Cursor / Grok Build | `~/.cursor/hooks.json`                    | Nothing further; Cursor reloads hooks automatically                           |
| OpenCode            | `~/.config/opencode/plugins/praxis.js`    | Restart OpenCode. Works with plugin API v1 (1.18.29 and later) and v2         |
| Google Antigravity  | `~/.gemini/config/hooks.json`             | Nothing further                                                               |
| Hermes Agent        | A marked block in `~/.hermes/config.yaml` | Approve each hook when Hermes first asks                                      |

praxis edits a Hermes `config.yaml` only when it has no `hooks:` section of its own; otherwise it prints
the entries for you to add. In the shared JSON hook files (`settings.json`, `hooks.json`) praxis adds and removes
only its own entries, but the file is rewritten with two-space indentation. Hermes runs its end-of-turn check only after turns that edited code.

### The stop gate

With hooks installed, the agent cannot end its turn while a trusted repository's checks fail. Create
`.praxis/checks.json` in the repository:

```json
{ "commands": ["npm run lint", "npm test"] }
```

Then run `praxis trust` in that repository, at your own terminal: it shows the commands and asks you to
confirm, and refuses when no person is at the keyboard, which keeps an agent from approving its own
commands. The gate runs only a checks file whose exact contents you trusted, so cloning a repository never makes it run
commands. After three blocked attempts in a session it lets the agent stop, so a broken check cannot trap
it in a loop. [SECURITY.md](https://codeberg.org/pattik/praxis/src/branch/main/SECURITY.md) describes the limits of these protections.

## Kits

A kit carries what worked in one project to the next: a design system, a house style, a release process.
It is an Agent Skill with a short description, saved under `~/.praxis/kits`, and it never loads anywhere on
its own.

1. **Capture.** At the end of a project, ask your agent to capture a kit. The `praxis-capture` skill drafts
   it in `.praxis/kit-drafts/<name>`: the decisions that held up, each with its reason, and nothing secret.
2. **Save.** Review the draft, then run `praxis kit save .praxis/kit-drafts/<name>` at your terminal. praxis
   checks it, shows you the summary, the skill's own text and a fingerprint, and asks before saving. It
   writes exactly what it showed, and refuses symbolic links, control characters and common token formats.
3. **Offer.** With hooks installed, each new session in a project tells the agent which of your kits are not
   there yet, and the agent asks whether you want any. `praxis kit skip` stops the offer for a project.
4. **Apply.** `praxis kit apply <name>` copies the kit into the project's `.claude/skills` and
   `.agents/skills` after you confirm, and records it in `.praxis/kits.json`. Commit it to share it.

Saving, importing, applying, removing and skipping kits need you at an interactive terminal, and the guard refuses agents that
try to run those commands, so an agent can suggest a kit but never add one. The offer itself is context
for the agent: Claude Code, Codex, Copilot CLI and Antigravity receive it from a session-start hook. Cursor's
session-start context has open reports of not reaching the model, and OpenCode and Hermes have no
equivalent yet; there, run `praxis kit list` yourself.

### Team kits

A team keeps its kits in a repository, one directory per kit, and each member imports them:

```console
praxis kit import ./team-kits     # shows each new or changed kit with its fingerprint, then asks
```

praxis never fetches anything itself. Fetch the repository at a pinned commit with git, or with a tool such
as [ftch](https://codeberg.org/prove/ftch), which also checks the commit's signature. A project can recommend
kits by name in `.praxis/kits.json`, `{ "recommended": ["team-style"] }`: the session-start offer lists them
first, and names any the user has not saved yet.

## Report

`praxis report` summarises what the hooks did: what the guard refused, by category, how often the stop gate
kept an agent working and whether the checks then passed, broken down by tool and project.

```console
praxis report             # the last 7 days
praxis report --days 30 --json
```

The hooks keep the log in `~/.praxis/log`. It records the category of each event, the tool and the project's
directory name, never commands, file contents or check output, and it never leaves your machine.
`PRAXIS_LOG_PROJECTS=0` leaves project names out, `PRAXIS_NO_LOG=1` turns the log off, and
`praxis uninstall` deletes it.

## How it works with each tool

| Tool                | Instructions                         | Skills                      | Reviewer agents                                            |
| ------------------- | ------------------------------------ | --------------------------- | ---------------------------------------------------------- |
| Claude Code         | `~/.claude/CLAUDE.md`                | `~/.claude/skills`          | `~/.claude/agents`, plan mode                              |
| OpenAI Codex        | `~/.codex/AGENTS.md`                 | `~/.agents/skills`          | `~/.codex/agents/*.toml`, read-only by instruction         |
| GitHub Copilot CLI  | `~/.copilot/copilot-instructions.md` | `~/.copilot/skills`         | `~/.copilot/agents/*.agent.md`, read and search tools only |
| OpenCode            | `~/.config/opencode/AGENTS.md`       | `~/.config/opencode/skills` | `~/.config/opencode/agents`, edit and shell denied         |
| Cursor / Grok Build | Settings UI, or `--project`          | `~/.cursor/skills`          | `~/.cursor/agents`, `readonly: true`                       |
| Google Antigravity  | `~/.gemini/AGENTS.md`                | `~/.gemini/config/skills`   | `~/.gemini/config/agents`, command execution off           |
| Hermes Agent        | `~/.hermes/SOUL.md`                  | `~/.hermes/skills`          | None: Hermes delegates with its `delegate_task` tool       |

## Safety

- In files it shares with you, such as `CLAUDE.md` or a tool's settings, praxis adds and removes only its
  own block or entries. It never overwrites or deletes a file it did not write, or one you edited after it
  wrote it, unless you pass `--force`.
- Hooks run with the Node.js that ran `praxis install --hooks`, so they work even when `node` is not on the
  agent's `PATH`. Run the install again after you move or remove that Node.js.
- It makes no network requests and sends no telemetry. It has no runtime dependencies.
- Uninstall removes what it installed and restores your instruction files byte for byte. Backups made
  by `--force` are left for you to delete.
- Files that are not UTF-8 text are never edited.

See [SECURITY.md](https://codeberg.org/pattik/praxis/src/branch/main/SECURITY.md) for reporting vulnerabilities and verifying releases.

## Recommended: run agents in a sandbox

praxis shapes how an agent behaves; it cannot stop a determined or compromised agent. For work that
matters, also isolate the agent from your machine. [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/)
(the `sbx` CLI) is a good default:

- Each sandbox is a microVM with its own kernel, not a container sharing yours.
- Outbound network traffic is denied unless a policy allows it.
- API keys and tokens stay in your OS keychain; a host-side proxy adds them to approved requests, so the
  agent never sees them.
- The host's Docker daemon is out of reach.

It runs Claude Code, Codex, Copilot, Cursor and OpenCode, among others, on Windows 11, macOS on Apple
silicon and Ubuntu 24.04+, without Docker Desktop. The local CLI is free; it needs a Docker account.

```console
winget install -h Docker.sbx           # or: brew install docker/tap/sbx, apt install docker-sbx
praxis install --project .             # the sandbox does not see ~/.claude; the repo carries the standard
sbx run claude --clone .               # the agent works on a private clone, not your checkout
```

Configure it deliberately:

- **Stay current.** Versions before 0.42.0 had sandbox-escape vulnerabilities (CVE-2026-77179,
  CVE-2026-79994).
- **Choose the Locked Down network policy**, then review `sbx policy ls` and remove broad entries you do not
  need.
- **Use `--clone` or read-only (`PATH:ro`) mounts** for code you do not fully trust. With the default
  read-write mount, the agent can change files that later run on your machine: git hooks, CI configuration,
  build scripts and package manifests. Review those before running anything on the host.
- **Give the sandbox narrow credentials,** such as a repository-scoped GitHub token
  (`sbx secret set github --command 'gh auth token'`), and turn off SSH-agent forwarding unless you need
  it (see `sbx run --help`).
- **Keep MCP servers remote or inside the sandbox.** Local stdio MCP servers run on the host.
- **Sign commits from the host.** Your signing keys are not available inside the sandbox.

User-level praxis files and hooks are not imported into a sandbox, so install the standard per project with
`--project`. The sandbox supplies the isolation that the praxis hooks only approximate.

## Recommended: Git and forge settings

[`templates/git`](https://codeberg.org/pattik/praxis/src/branch/main/templates/git) holds a Git configuration to include from your own (object checks, no
unencrypted transports, no accidental merges, safe force-push), a Conventional Commits message template and a
`.gitattributes` for consistent line endings. The docs site's _Git and forge settings_ guide explains each one
and lists the repository settings worth turning on: two-factor authentication, a protected main branch, signed
commits, read-only CI tokens and trusted publishing.

## Design

The standard follows what published guidance and practice agree works:

- Short always-on instructions in calm, specific prose, each rule with its reason; detail in skills
  loaded on demand.
- No escalating emphasis, personas or contradictory rules, which make models worse rather than better.
- Evidence before claims, and review by a reviewer that sees the change but not the author's reasoning.
- Hooks for the few rules that must hold every time.

[SCOPE.md](https://codeberg.org/pattik/praxis/src/branch/main/SCOPE.md) explains what belongs in the project. [NOTICE](https://codeberg.org/pattik/praxis/src/branch/main/NOTICE) lists the sources the
standard draws on.

## Development

Development needs Node.js 22 or later; the published package runs on Node.js 20.12 or later.

```console
npm ci
npm run check    # format, lint, type check and tests
npm run build
```

[CONTRIBUTING.md](https://codeberg.org/pattik/praxis/src/branch/main/CONTRIBUTING.md) explains how to propose changes, including the evidence a change to the
standard needs. [docs/manual-testing.md](https://codeberg.org/pattik/praxis/src/branch/main/docs/manual-testing.md) checks praxis inside each agent tool, and
[CHANGELOG.md](https://codeberg.org/pattik/praxis/src/branch/main/CHANGELOG.md) records every change with the standard's and the installer's versions.

## License and disclaimers

Apache License 2.0. See [LICENSE](https://codeberg.org/pattik/praxis/src/branch/main/LICENSE) and [NOTICE](https://codeberg.org/pattik/praxis/src/branch/main/NOTICE).

- **Independent project.** praxis is a personal project. It is not affiliated with, sponsored by or endorsed by
  any employer, AI vendor or tool maker, and it draws only on the published sources listed in NOTICE.
- **No guarantee of agent behavior.** praxis gives instructions to AI coding agents. It cannot control what an
  agent does, and agents may ignore or misapply its rules. The hooks reduce some risks but are not a security
  boundary. You remain responsible for reviewing every change, command and commit an agent makes. praxis is
  provided "as is", without warranty; see sections 7 and 8 of the license.
- **Trademarks.** Product names such as Claude Code, Codex, GitHub Copilot, Cursor, OpenCode, Antigravity and
  Hermes Agent are trademarks of their respective owners. They are used only to name the tools praxis works
  with. The license grants no right to use the name "praxis" (section 6); you may use it to refer to this
  project, and a modified version you distribute should carry a different name.
