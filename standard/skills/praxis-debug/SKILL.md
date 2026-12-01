---
name: praxis-debug
description: Use when a test fails, a bug is reported, behavior is unexpected, or a previous fix did not hold. Finds the root cause from evidence before any code is changed, and stops to rethink after repeated failed fixes.
---

# Debug from evidence

Fixing a symptom moves the bug. Debugging is the work of finding the cause; the fix is usually small
once the cause is known.

## When to use

- A failing test, error, crash, wrong output or performance regression.
- A fix that did not work, or a bug that came back.

## When not to use

- Writing new behavior with no defect involved.

## Process

1. **Reproduce.** Get a reliable, minimal reproduction: the exact command, input and observed output.
   If you cannot reproduce it, gather evidence (logs, versions, environment) before changing anything.
2. **Read the evidence.** Read the full error, stack trace and surrounding code. Check what changed
   recently, in the code, dependencies, configuration and environment.
3. **Trace to the source.** Follow the bad value or state backwards to where it first became wrong. The
   place where an error surfaces is rarely where it originates.
4. **One hypothesis at a time.** State it, predict what you will observe if it is true, and test that
   prediction with the smallest experiment. Change one variable per experiment.
5. **Fix the cause.** Write a test that fails because of the bug, then make the smallest change that
   fixes the cause. Add validation at other layers only where it prevents the same class of fault.
6. **Stop after three failed fixes.** Three failures mean the model of the problem is wrong. Step back,
   question the design or your assumptions, and discuss with the user before a fourth attempt.

## Red flags

- Changing code before you can explain the failure.
- Several changes made at once "to see if it helps".
- A fix that adds a special case, retry, sleep or broad exception handler without an explanation of why
  the fault happens.
- Declaring a fix without the failing test now passing.

## Verification

- The reproduction now behaves correctly, and the new test fails without the fix and passes with it.
- The report states the root cause in one or two sentences.
