# Scope

praxis is a standard of practice for AI coding agents, and an installer that delivers it to the tools
people use. This file says what belongs in the project, so that it stays small enough to trust.

## In scope

- **The core standard:** short, always-on guidance on approach, engineering, security, verification,
  review, writing and conduct, applicable to any model and any organization.
- **Skills** for procedures that are too long for the core and needed only for some tasks.
- **Reviewer agents** that let one model review another's work.
- **Opt-in hooks** that enforce what prose cannot.
- **Adapters** for agent tools with a documented, file-based configuration.

## Out of scope

- Stack- or vendor-specific advice, such as a framework's best practices or a hosting provider. Those
  belong in project instructions or separate skill collections.
- Organization-specific policy. Organizations should layer their own instructions on top; the standard
  already defers to them.
- Personas, role-play and motivational framing. Published guidance and testing show they do not improve
  results.
- Workflow orchestration, planning state machines and agent harnesses.
- Anything that needs network access, telemetry or a background service.

## Changing the standard

A change to the core or a skill needs evidence: an observed failure it fixes, and a source or test
showing the new wording works better. Every rule carries its reason. Rules are written as calm, specific
prose without escalating emphasis, and new rules must not contradict existing ones. The core stays under
200 lines.

## Roadmap

- Evaluations that check each skill triggers when it should, and not otherwise.
- Project-scoped skills and agents.
