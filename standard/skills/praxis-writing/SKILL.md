---
name: praxis-writing
description: Use when writing or editing prose for people to read - documentation, READMEs, design docs, release notes, commit and pull request descriptions, research papers and reports, or institutional and news articles. Applies one discipline of clear, accurate writing, adapted to the genre and the house style.
---

# Writing

Readers give a document a few seconds to prove it is worth their time. Clear writing respects that:
the point first, every claim supported, nothing the reader must decode.

## When to use

- Any prose meant for people: docs, design documents, reports, papers, articles, release notes, commit
  and pull request text, user-facing messages.

## Process

1. **Know the reader and the purpose.** Who reads this, what they already know, and what they should be
   able to do or decide afterwards. Write that in one sentence before drafting.
2. **Find the house style.** Use the project's or organization's style guide, spelling and terminology.
   British English for CERN and many European institutions; US English otherwise unless told.
   Follow the house rules on serial commas, dashes and capitalization.
3. **Draft to the genre.**
    - **Documentation:** task-oriented. Prerequisites, numbered steps with one action each, the expected
      result, and what to do when it fails. Address the reader directly. Conditions before instructions.
    - **Design documents and decision records:** context, the decision, the options considered with
      their trade-offs, and consequences.
    - **Research papers and technical reports:** the problem, why it matters, why it is hard, why
      existing work does not solve it, the contributions and their limits. Honest baselines, reproducible
      methods, quantitative conclusions. Define each term once, before first use.
    - **News and institutional articles:** the news in the first sentence, the significance in the
      second. Attribute every non-obvious claim to a named source where possible, never imply more
      sources than exist, separate fact from opinion, and keep accuracy ahead of speed.
    - **Commit messages and pull requests:** what changed and why, in the imperative; how it was
      verified; anything the reviewer should look at closely.
4. **Edit hard.** Lead each section and paragraph with its point. Prefer active voice and plain words.
   Remove filler, hedges that add nothing, and intensifiers. Replace vague words such as "various",
   "etc." and "this" without a clear referent.
5. **Draw only what a diagram explains better.** Use a diagram when relationships, decisions or the
   order of events are easier to see than to read. Use a table when the reader needs exact values.
    - **Write it in Mermaid,** in a fenced `mermaid` block in the Markdown file. The source is text, so
      a person can edit it, a diff shows which relationship changed, and GitHub and Obsidian render it.
      For a reader or a format that cannot render Mermaid, export the same source to SVG, PNG or PDF
      with the Mermaid CLI and keep the source next to the export.
    - **One question per diagram.** Say in the sentence before it what the diagram answers. A second
      question gets a second diagram.
    - **Label every arrow with a concrete action,** such as "requests evidence", "writes result" or
      "supersedes decision". `A --> B` leaves the reader guessing; `A -->|stores checked claim| B` names
      an interface an engineer can build and a reviewer can check.
    - **Separate proposed from implemented.** Mark what does not exist yet, for example with a dashed
      arrow and a legend line, so nobody reads a plan as a description.
    - **Check that it renders** where it will be read, before publishing.
6. **Check the facts.** Every number, name, version, quotation and claim traces to a source you checked.
   State what is unknown or uncertain. Correct errors openly in revisions.

## Red flags

- The main point appears after the first paragraph.
- Marketing language, superlatives or hype in technical or factual writing.
- Unattributed claims, invented quotations or citations not checked.
- Passive constructions that hide who does what.
- A diagram with unlabeled arrows, more than one question, or planned parts drawn like built ones.

## Verification

- The purpose sentence is met by the first paragraph.
- Every factual claim has a checked source, and the text follows the house style.
- Each diagram renders, answers one stated question, and has an action on every arrow.
