# Contributing to praxis

Thank you for helping. praxis is a standard that other people's agents follow, so changes are held to a
higher bar than in most projects: every rule needs a reason and evidence, and every change to the installer
needs tests. This guide says how to propose each kind of change.

Please read [SCOPE.md](SCOPE.md) first. Contributions outside its scope will be declined however good they are.

## Ways to help

- **Report a rule that misled an agent.** Open an issue with the agent and model, what you asked, what the
  agent did, and the rule you think caused it. A transcript helps most; remove anything private first.
- **Review the rules.** Read the [rules](https://codeberg.org/pattik/praxis/src/branch/main/standard/core.md)
  and challenge any that are wrong, vague or unsupported. Reviews from maintainers and security engineers
  are especially welcome.
- **Run the evaluations** on models we have not tried, and share the raw results file.
- **Fix bugs or add support for an agent tool** with a documented, file-based configuration.

Report security vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), not in an issue.

## Changing the standard

A change to the core, a skill or a reviewer agent needs, in the pull request description:

1. **The problem:** an observed failure, with the agent, model and a transcript or a clear reproduction.
2. **The change:** the old and new wording, and the rule ID it affects.
3. **The evidence** that the new wording works better: an evaluation run, a published source, or both.
   Wording that only sounds better is not enough.
4. **The cost:** the core is always loaded, so additions must earn their place. It stays under 200 lines.

Rules are written as calm, specific prose with a reason, without capital-letter emphasis, personas or
threats, and they must not contradict each other. Rule IDs are permanent: a new rule gets the next number in
its section, a withdrawn rule's ID is retired, and a rule whose meaning changes gets a new ID. Every change
to the standard gets a CHANGELOG entry under the standard's version, with its evidence.

## Changing the installer or hooks

- Development needs Node.js 22 or later; the package runs on 20.12 or later. There are no runtime
  dependencies, and new ones will not be accepted.
- `npm ci`, then `npm run check` runs formatting, lint, type checks and tests. It must pass on Windows and on
  Linux. CI runs the Linux checks; run Windows yourself if you can.
- Add a test that fails without your change. Hook changes need tests for the exact input and output format of
  each affected tool, with a link to that tool's documentation.
- The guard and the kit checks are security code. Add a negative test for each bypass you close, and say in
  the pull request what the change does not cover.
- Keep diffs small and focused, follow the existing style (Prettier at 120 columns, strict ESLint), and write
  comments only to explain why.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`,
  `refactor:` and so on, with an imperative subject of 72 characters or fewer and a body that says why.
- Sign off every commit to certify the [Developer Certificate of Origin](https://developercertificate.org/):
  `git commit -s`. By signing off you state that you wrote the change or have the right to submit it under
  the project's license.
- Contributions are accepted under the Apache License 2.0, the same license as the project.
- One logical change per pull request. Describe what changed, why, and how you verified it.

## AI-assisted contributions

Using an AI agent is fine, and praxis exists to make agents better at this. You remain the author: you must
understand every line you submit, have run the checks yourself, and be able to answer review questions
without asking the agent. Say in the pull request which parts an agent wrote. Submissions that look
unreviewed will be closed.

## Conduct

Be direct, specific and kind. Criticise work, not people. Harassment or personal attacks are not tolerated,
and the maintainer may remove comments or contributors that break this. Report problems privately to the
maintainer through the contact details on the Codeberg profile.
