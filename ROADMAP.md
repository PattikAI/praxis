# Roadmap

praxis is public before it is proven. This page lists what is still to be shown, so nobody mistakes a careful
default for a measured result. Each item closes with something you can check: a file, a published result or a
release.

## Before 1.0

### Tested by hand in every supported tool

The automated tests cover the installer, hooks and kits on Windows and Linux. They do not show that each agent
tool loads the standard and honours the hooks the way its documentation says.

- [ ] Run the nine scenarios in [docs/manual-testing.md](docs/manual-testing.md) in Claude Code, Codex,
      Copilot CLI, Cursor, OpenCode, Antigravity and Hermes Agent.
- [ ] Publish the filled-in results table, including failures and tool limits found.

### Evaluated with enough runs to show an effect

The [evaluation suite](evals/README.md) works, but no run so far is large enough to say whether praxis changes
outcomes.

- [ ] Pilot: at least 10 runs per task per condition, interleaved with a recorded seed, on one model.
- [ ] Repeat on models from at least three vendors, including an open-weight model.
- [ ] Add tasks taken from real open-source repositories, with a held-out set the rules were not tuned on.
- [ ] Publish raw results, transcripts and confidence intervals, whatever they show.

### Verifiable releases

- [ ] Signed tags and npm provenance, published from CI rather than a personal machine.
- [ ] Documented steps to verify a release.

### Reachable

- [ ] Docs site hosted on its own domain.
- [ ] Read-only mirrors on GitLab and GitHub that point issues back to Codeberg.

## After 1.0

- An external security review of the hooks and installer.
- Organization support: a shared policy and kits distributed through git.
- A standard specification with the rationale and sources for every rule.

## How items change

Anyone can propose an item or argue one should be dropped: open an issue with the problem it solves. Items move
to the [changelog](CHANGELOG.md) when they ship.
