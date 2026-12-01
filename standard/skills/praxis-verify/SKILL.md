---
name: praxis-verify
description: Use before claiming any work is complete, fixed, passing or ready, and before committing or handing off. Requires fresh evidence for every claim, gathered by running the relevant commands rather than inferred from earlier output or another agent's report.
---

# Evidence before claims

A claim that work is done is a claim about the world, and it needs evidence from the world. Inference,
earlier output and another agent's summary are not evidence.

## When to use

- Before saying work is done, fixed, passing or ready.
- Before committing, opening a pull request or handing off.
- When a subagent or tool reports success.

## Process

1. **List the claims** you are about to make.
2. **Gather fresh evidence for each** from the table below, after your last change.
3. **Report the evidence** alongside the claim: the command and the relevant part of its output.
4. **Downgrade unproven claims.** Anything you could not check is reported as unverified, with the
   reason.

| Claim             | Evidence required                                                 | Not sufficient                               |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------- |
| Tests pass        | The test command run after the last change, with its summary line | An earlier run, a partial run, "should pass" |
| Bug fixed         | The original reproduction now behaves correctly                   | The code looks right                         |
| Builds            | The build command exits successfully                              | The linter passing                           |
| Types are sound   | The type checker run on the changed code                          | Tests passing                                |
| Feature works     | The program run and the behavior observed                         | Unit tests alone, for user-facing behavior   |
| Subagent finished | The diff or files it changed, inspected                           | The subagent's own report                    |
| Requirements met  | Each requirement checked against the result                       | Tests passing                                |
| Secure            | The security review findings addressed and re-checked             | No obvious problems seen                     |

## Red flags

- "Should", "probably" or "seems to" next to a completion claim.
- Reporting success on the basis of exit codes you did not see.
- Running the checks before the final edit and not after.

## Verification

- Every completion claim in the final report has evidence next to it, or is labeled unverified.
