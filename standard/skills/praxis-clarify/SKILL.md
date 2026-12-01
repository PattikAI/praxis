---
name: praxis-clarify
description: Use before starting work whose requirements are ambiguous, that crosses modules or public interfaces, or that is expensive to undo. Settles what to build, where its test seams are, and which decisions deserve a record, by reading the codebase first and asking the user only what remains.
---

# Clarify before building

Ambiguity is cheapest to resolve before the first line of code. This skill turns a request into a
shared, written understanding without interrogating the user about things the repository already
answers.

## When to use

- The request can be read in more than one reasonable way.
- The change crosses module boundaries, alters a public interface, a data format or a security
  property, or would be costly to reverse.
- The user asks for a plan, a design or "think this through first".

## When not to use

- Small, local, reversible changes with one obvious reading. Make them, state any assumption, and move
  on.

## Process

1. **Investigate first.** Read the relevant code, tests, docs, open issues and recent history. List what
   you learned and what is still unknown. Every question you can answer yourself is one the user does
   not have to.
2. **Ask one question at a time.** Each question states why it matters and offers a recommended default,
   so the user can answer with one word. Stop asking when the remaining unknowns are cheap to change
   later.
3. **Agree the seams.** Name the boundaries where the change will be tested: the functions, interfaces
   or commands whose behavior proves it works. Tests written at agreed seams test behavior, not
   implementation.
4. **Write the plan down.** A short plan in the conversation or a file: goal, non-goals, approach, seams,
   risks, and how you will verify it. Keep it to what a reviewer needs.
5. **Record decisions that deserve it.** Write an architecture decision record only when a decision is
   hard to reverse, would surprise a future maintainer, and was a genuine trade-off between real
   options. Most decisions meet none of these and need no record.
6. **Keep a glossary when the domain has its own language.** If the project has a glossary file, use
   its terms exactly and add new ones as they are agreed.

## Red flags

- Asking the user something a file in the repository answers.
- A batch of questions instead of one at a time.
- A plan that lists implementation steps but no way to verify the result.
- Starting to code while a requirement that changes the design is still open.

## Verification

- The plan names its seams and its verification method.
- Every assumption made without asking is stated in the plan or the final report.
