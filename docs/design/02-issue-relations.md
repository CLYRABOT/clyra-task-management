# Issue relations and hierarchy

Rules for parent/sub-issues and issue relations (`blocks`, `related`, `duplicate`), where they are enforced, and
how they reach clients. Code: `packages/commands/src/issues.ts`, `packages/sync-client/src/replica.ts`. Tests:
`issues.test.ts` (relations block) and `replica.test.ts`.

## Rules

| Rule                                                                                      | Enforced in                                                            |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| An issue can't be its own parent or relate to itself                                      | command + DB CHECK (`issue_not_own_parent`, `issue_relation_not_self`) |
| No parent loops (A → B → A); hierarchy depth at most 50                                   | command (walks the parent chain)                                       |
| `related` is symmetric: A related B and B related A are one link                          | command (rejects the reverse as a duplicate)                           |
| `duplicate`: the reverse (B duplicate of A when A duplicate of B) is rejected             | command                                                                |
| No `blocks` loops, direct or through other issues                                         | command (recursive CTE over `blocks` edges)                            |
| One row per (issue, related issue, type)                                                  | DB unique index                                                        |
| Both issues must be visible to the actor; writing needs `issue.write` on the issue's team | policy (`authorize`)                                                   |
| Either side's team may delete a relation                                                  | command                                                                |

## Concurrency

Loop checks read the graph and then write, so two concurrent writes could each pass and together form a loop.
Every graph-changing command (parent change, relation create) takes
`pg_advisory_xact_lock(hashtextextended('issue-graph:' || workspace_id, 0))` first, which serializes graph writes
per workspace. Rows are locked in id order to avoid deadlocks; `/sync/mutate` retries Postgres `40P01`/`40001`.

## Deletes and moves

- Deleting an issue hard-deletes its relations (a `D` for each, sent to both sides' team groups) and detaches its
  children (`parent_id = null`, a `U` for each child).
- Moving an issue to another team sends, in order: issue `D` to the old team group, issue `I` to the new team group,
  the kept `issue_label` rows `I`, then each relation `I` to the old team, the new team and the other side's team, so
  every client that can still see one side has the link. The old identifier is kept as an alias.

## Client replica

The client holds only rows it is allowed to see. When an issue leaves the replica (deleted, moved to a team the
user can't see, or the team is dropped), its `issue_label` rows go with it. A relation is removed only when
**neither** side remains locally. This is judged at the end of the whole delta batch, so a move (`D` then `I` in the
same batch) never drops a relation by mistake.
