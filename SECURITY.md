# Security policy

praxis writes instructions that AI agents follow and can register hooks that run on your machine, so a
compromised release would be serious. Please report vulnerabilities privately.

## Reporting

Contact the maintainer privately through the contact details on the Codeberg profile, rather than in a
public issue.
Include the affected version, the impact, and steps to reproduce. Expect an acknowledgement within a
week.

Please do not open public issues for vulnerabilities until a fix is released.

## Supported versions

Only the latest release receives fixes.

## Design commitments

- **No network access at runtime.** The installer reads only the files in its own package. It sends no
  telemetry.
- **No runtime dependencies.** The published package depends on Node.js alone.
- **Ownership tracking.** Every file praxis writes is recorded with its SHA-256. praxis never overwrites
  or deletes a file it did not write, or one you edited after it wrote it, unless you pass `--force`, and
  then it keeps a backup.
- **Hooks are opt-in.** Nothing runs automatically unless you pass `--hooks`. Codex and Hermes also ask you
  to approve each hook before it runs. The stop gate runs a
  repository's checks only after you trust that exact checks file with `praxis trust`; any change to the
  file revokes the trust.
- **Trust needs a person.** `praxis trust` shows the exact commands and asks for confirmation at an
  interactive terminal, and refuses otherwise. The guard also denies agent attempts to run
  `praxis trust` or `praxis uninstall`, to touch praxis's state directory from the shell (including through `sh -c` wrappers,
  command substitution and quoting), and to change it with file-editing tools.
- **Kits need a person.** `praxis kit save`, `import`, `apply`, `remove` and `skip` show what will change and ask at
  an interactive terminal, and the guard refuses agents that try to run them. Before you approve, praxis
  shows the skill's own text and a fingerprint, then writes exactly what it showed. Kits with symbolic
  links, control characters or text that looks like a key or token are refused; the token check is a safety
  net for common formats, not a guarantee. The session-start offer passes kit descriptions to the agent as
  quoted data and changes nothing.
- **Pinned installs.** Pin the exact version you install, for example `npx @pattik/praxis@0.1.0`, and run
  `praxis plan` first to see every file it will touch.
- **Signed releases (planned).** Releases are not signed yet. Signed tags and npm provenance, published from
  GitLab CI, are planned; this section will say how to verify them once they exist.

## Limits

The guard and the trust checks deter a cooperative agent that makes mistakes or meets injected
instructions. They are not a sandbox. An agent with unrestricted shell access can still write
files through other programs. If you run agents on untrusted input, run them in a sandbox such as Docker
Sandboxes (`sbx`), configured as described in the README under "Recommended: run agents in a sandbox", or
at least use your tool's own sandbox or permission settings, and keep `PRAXIS_HOME` outside the
directories the agent may write to.

An interactive terminal is evidence of a person, not proof. An agent whose tools run commands in a
pseudo-terminal could answer a `praxis trust` or `praxis kit` prompt itself; the guard refusing those
commands is then the remaining barrier, and it recognizes common forms of the command, not every way to
run a program.
