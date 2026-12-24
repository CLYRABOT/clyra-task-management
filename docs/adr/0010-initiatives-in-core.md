# ADR-0010: Initiatives in the AGPL core, nested as a graph

**Status:** Accepted · 2026-12-24 · Changes the phase split in `docs/design/01-system-design.md`

## Context

The system design put initiatives in Phase 3 as a paid feature. Linear ships initiatives and sub-initiatives on
its paid plans; for a self-hosted team the feature is the step above projects ("what are we trying to achieve
this quarter"), and leaving it out makes Clyra feel incomplete next to Linear's free comparison. The data model
in the design doc also had a single `parent_id`, while Linear lets one initiative sit under several parents.

## Decision

- **Initiatives, sub-initiatives and project links live in the AGPL core.** Enterprise-only pieces may still come
  later (for example cross-workspace rollups or exports), but the feature itself is not gated.
- **Nesting is a graph, not a tree.** `initiative_parent (initiative_id, parent_id)` allows several parents per
  initiative. Rules, enforced in the command layer and shown to the browser through the same pure functions in
  `@clyra/domain` (`nestingProblem`): no self-nesting, no loops, at most 5 levels from the top to the bottom.
  Graph changes take a per-workspace advisory lock so two concurrent links can't form a loop together.
- **Projects link many-to-many** through `initiative_project`. An initiative's projects and progress include its
  sub-initiatives' projects at any depth, each project counted once.
- **Guests don't see initiatives.** They sync through a new `wsm:<workspace>` group (members except guests), and
  the `initiative.read` / `initiative.write` actions exclude guests. Every non-guest member can create and edit.
- **Deleting** an initiative is a soft delete; its parent, child and project links are removed. Children and
  projects stay.
- Each initiative gets a per-workspace number (`I-12`) and a collaborative rich-text description
  (`initiative:<id>:description`), like projects.

## Consequences

- `SYNC_SCHEMA_VERSION` went to 3; open clients reload once to pick up the new models.
- Changing a member to guest doesn't yet drop initiatives from their replica (there is no role-change command);
  that command must send the removals when it lands.
- Initiative updates (health posts), activity history and the progress graph are follow-ups, not part of this
  first cut.
