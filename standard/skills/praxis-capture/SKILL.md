---
name: praxis-capture
description: Use when the user asks to capture, save or reuse what worked in this project, such as a design system, a code style, a release process or a set of conventions, for future projects. Drafts a praxis kit for the user to review and save; never saves or applies it yourself.
---

# Capture a kit

A kit carries reusable practice from one project to the next: the decisions that held up and the reasons
for them. It is an Agent Skill plus a short description, and it reaches another project only when the user
adds it there. A good kit lets a future agent repeat what worked without rediscovering it.

## When to use

- The user asks to save, capture or reuse something from this project for later ones.
- Not for one-off facts about this project; those belong in the project's own documentation.

## Process

1. **Agree on the scope.** Ask the user what the kit should cover if it is not clear, and propose a short
   kebab-case name, such as `pattik-design` or `go-service-layout`.
2. **Collect decisions, not history.** Read the work and keep what a new project should reuse: values,
   rules, patterns and the reason behind each. Leave out project names, people, internal URLs, data,
   credentials and anything the user has not agreed to carry over.
3. **Keep only what held up.** Include choices the user kept or approved. Note rejected approaches only
   when knowing them saves a future project from repeating a mistake.
4. **Write the draft** in `.praxis/kit-drafts/<name>/`:
    - `kit.json`: `{ "name", "description", "summary", "source" }`. The description is one line under 200
      characters saying what the kit is. The summary says what it contains and why, in a few short lines.
      `source` names the project it came from, if the user is happy to record that.
    - `skill/SKILL.md`: front matter with `name: <name>` and a `description` that says when to use the
      skill. The body states each rule with its reason, then the process for applying it.
    - Supporting files under `skill/` when they are clearer as files, such as design tokens as CSS. Text
      only, and keep the whole kit small.
5. **Check it.** Re-read the draft as a stranger would: every rule has a reason, nothing is specific to
   this project unless it should be, and nothing secret is included.
6. **Hand it over.** Tell the user what the kit contains and that they can save it with
   `praxis kit save .praxis/kit-drafts/<name>` at their own terminal. Do not run that command, and do not
   write into the praxis kit store yourself: saving and applying kits is the user's decision.

## Red flags

- Copying a whole file or page into the kit instead of the decisions behind it.
- Rules without reasons, or reasons that only make sense inside this project.
- Credentials, tokens, customer data or internal hostnames anywhere in the draft.
- Running `praxis kit save` or `praxis kit apply` on the user's behalf.

## Verification

- `kit.json` parses and has a name, description and summary; `skill/SKILL.md` has matching front matter.
- The user has seen what the kit contains before they save it.
