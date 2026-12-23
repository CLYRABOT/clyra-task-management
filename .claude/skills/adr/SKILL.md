---

name: adr
description: Write an Architecture Decision Record in docs/adr for a significant technical decision (new dependency category, data model change, infrastructure, licensing). Use when a decision changes architecture or reverses an earlier ADR.
---

# ADR

1. `ls docs/adr` and take the next number (`NNNN-kebab-title.md`).
2. Use the structure of the existing ADRs: **Status** (Proposed/Accepted/Superseded by NNNN), **Context**, **Decision**,
   **Consequences** (good and bad), **Alternatives considered**.
3. Keep it short and concrete: numbers, versions, links to the design doc sections.
4. Add it to `docs/adr/README.md`. If it supersedes one, mark the old ADR's status.
5. If it changes the system design, update `docs/design/01-system-design.md` in the same change.
