---
name: praxis-dependencies
description: Use before adding, upgrading or removing a dependency, package, action, container image or remote script, and whenever an install fails or a package name is unfamiliar. Verifies the dependency is real, intended, maintained and pinned.
---

# Dependencies

Every dependency is code you ship without writing, and a package name suggested from memory may not
exist, or may belong to an attacker who registered it because models suggest it.

## When to use

- Adding, upgrading or replacing a package, library, plugin, CI action, base image or downloaded tool.
- An install command fails, or suggests a different name.

## Process

1. **Justify it.** Check whether the standard library or an existing dependency already does the job.
   A few lines of clear code beat a dependency for a trivial function.
2. **Confirm identity.** Find the package on its official registry and confirm it is the intended
   project: the repository link, maintainers, download history and age. Watch for look-alike names.
3. **Assess health.** Recent maintenance, open security advisories, license compatibility with the
   project, and the size of what it pulls in transitively.
4. **Pin it.** Exact versions or a lockfile; commit hashes for CI actions and remote sources; digests for
   container images. Record integrity hashes where the ecosystem supports them.
5. **Stop on surprises.** If an install fails, a name cannot be found, or the registry suggests a
   different package, stop and ask the user. Never try alternative names until one installs.
6. **Report it.** State what was added, why, its license, and how it is pinned.

## Red flags

- Installing a package to see whether it exists.
- `curl | sh`, `@latest`, floating tags or unpinned remote scripts in builds.
- A dependency added for a single small function.
- A license incompatible with the project.

## Verification

- The lockfile or pin changed as expected, the build and tests pass, and the report lists the new
  dependency with its justification and license.
