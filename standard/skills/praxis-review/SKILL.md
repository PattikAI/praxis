---
name: praxis-review
description: Use before declaring non-trivial code ready, before a commit or pull request, or when asked to review a change. Runs an independent review on the diff and the requirement alone, preferably on a different model or vendor, checking requirement fit first and code quality second.
---

# Independent review

The author of a change is the worst-placed reviewer of it: they read what they meant, not what they
wrote. A useful review comes from a reviewer who sees the artifact and the contract, not the author's
reasoning or claims.

## When to use

- Code is about to be called ready, committed or proposed.
- The user asks for a review of a diff, branch or pull request.

## When not to use

- Trivial, mechanical changes such as typo fixes or formatter output.

## Process

1. **Fix the inputs.** Record the base and head commits, or capture the diff. Write the requirement in a
   few sentences. Do not pass on your reasoning, your chat history or your opinion of the change.
2. **Choose the most independent reviewer available,** checking each option exists before using it:
    1. A reviewer on a different model: a configured `praxis-reviewer` agent pinned to another model, or
       another installed agent CLI run in its read-only or plan mode (check its `--help` for the exact
       flags). A reviewer from another vendor is the most independent, but it sends the code to that
       vendor: use one only when the user or the organization's policy allows that service. Confidential
       code stays inside approved tools.
    2. A fresh-context subagent, such as `praxis-reviewer`, on the same model.
    3. Yourself, re-reading the whole diff top to bottom as a stranger, against the requirement.
3. **Review in two passes.**
    - **Requirement fit:** does the change do what was asked, all of it, and nothing else? Check missing
      cases, error paths, and interfaces or behavior changed without being requested.
    - **Quality:** correctness, edge cases, concurrency, security, error handling, tests that would fail
      if the code broke, naming, complexity and maintainability, and consistency with the codebase.
4. **Classify findings.** Blocking: defects, security issues, requirement gaps, missing verification.
   Should fix: maintainability problems that will cost later. Optional: taste, labeled as such.
   Each finding names the file and line, the problem and a concrete fix.
5. **Act on findings with judgment.** Verify each against the code. Fix the real ones and re-run
   verification. Push back with evidence on findings that are wrong. Re-review after substantial
   fixes.

## Red flags

- Giving the reviewer your summary of the change instead of the diff.
- A review that only finds style issues on a complex change.
- Applying every suggestion without checking it.
- Shipping with blocking findings unresolved and unreported.

## Verification

- The report states which reviewer was used, its blocking findings, and how each was resolved.
