---
name: praxis-security-review
description: Use for changes that handle untrusted input, authentication, authorization, secrets, cryptography, file paths, network access, deserialization, process execution or dependencies, and whenever the user asks for a security review. Builds a small threat model and checks the change against common weakness classes.
---

# Security review

Security defects are cheapest to prevent while the code is being written, and most of them belong to a
small number of well-known classes. This review looks for those classes deliberately.

## When to use

- The change touches a trust boundary: input from users, files, networks, other processes or models.
- It handles credentials, tokens, keys, personal data, cryptography or permissions.
- It adds or updates dependencies, build steps or CI.

## Process

1. **Draw the threat model in a few lines.** What are the assets, who are the actors, where are the trust
   boundaries, and what can an attacker control? Write it down; a review without one checks only the
   obvious.
2. **Check the change against these classes,** at each boundary it touches:
    - Injection: SQL, shell, template, path, LDAP, header and log injection. Use parameterized APIs and
      argument arrays, never string building.
    - Path traversal and unsafe file handling: canonicalize and confine paths, refuse symlink escapes,
      create files with safe permissions.
    - Memory safety in unsafe languages: bounds, lifetimes, integer overflow, use of bounded functions.
    - Authentication and authorization: every operation checks who is acting and whether they may;
      failures deny.
    - Secrets: none in code, logs, errors, URLs or history; loaded from a secret store; rotated if exposed.
    - Cryptography: vetted libraries, current algorithms and parameters, authenticated encryption,
      constant-time comparison, no custom constructions.
    - Deserialization and parsing of untrusted data: safe loaders, size and depth limits.
    - Resource exhaustion: limits on sizes, counts, time and recursion.
    - Output handling: encode for the destination; treat model output as untrusted input.
    - Prompt injection and excessive agency, for code that feeds content to models or lets models act:
      separate instructions from data, restrict tools, require confirmation for consequential actions.
    - Supply chain: pinned and verified dependencies, minimal CI permissions, no unpinned remote scripts.
3. **Test the defences.** Add negative tests for the hostile inputs the threat model identified.
4. **Report.** List findings by severity with the attack scenario, location and fix, plus residual risks
   you could not rule out.

## Red flags

- `eval`, `exec`, `shell=True`, `system()`, or string-built queries and commands.
- Catching an authorization error and continuing.
- A new dependency, permission or network call with no stated reason.
- Disabling TLS verification, signature checks or sandboxing, even in tests that might ship.

## Verification

- The threat model is written down, every blocking finding is fixed or explicitly accepted by the user,
  and negative tests exist for the main attack paths.
