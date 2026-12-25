# ADR-0013: Documents organised by work, with access on the root of each tree

**Status:** Accepted · 2026-12-25

## Context

The system design ruled out "a general-purpose wiki": documents were to stay attached to projects (§1.2). Linear's
documents now live in several places: personal, workspace, team, project, initiative and issue. They nest up to five
levels, can be shared with people or by link, and can be published. The founder asked for the full model (Batch 4,
decisions D20–D28). That raises four questions: where a nested page's access lives, how inline comments stay attached
to text that people keep editing, how version history is stored, and who may open a document by link.

## Decision

- **Documents are organised by work, not as a free-form wiki** (D20). A document belongs to one container: personal
  (its owner), the workspace, a team, a project, an initiative or an issue. It may have sub-pages, up to 5 levels deep
  counting the top one. This revises the §1.2 non-goal: there's still no separate wiki product, but documents are no
  longer limited to projects.
- **Access lives on the root of each tree** (D24). The container, owner, direct members, link access and public access
  are stored on the root document. Every page stores `root_id` and resolves access through its root, so new pages
  inherit the parent's owner and sharing whoever creates them. Moving a subtree rewrites `root_id` and `depth` for all
  its pages in one transaction; moving into or out of a container is a move of the root.
- **One pure access function** (`documentAccess` in `@clyra/domain`) returns `owner | edit | view | none` from the root,
  the viewer, the viewer's workspace role and team access, and any recorded link view. The browser and the server use
  the same code.
- **Sync groups follow the container.** Workspace documents sync to `ws:`. Team, project, initiative and issue documents
  sync to their container's groups. Personal documents sync to `user:` of the owner, each direct member and each person
  who opened the link. Membership and link changes emit group changes, so replicas gain or drop documents live.
- **Opening by link is for active workspace members only, never guests** (D28). Opening a document by link records a
  `document_view` row (with `via_link`), and that row adds the document to the viewer's sync. Turning link access off
  takes it away again.
- **Inline comment anchors are a `commentThread` mark in the Yjs document** (D26). The mark carries the thread id, so
  the anchor moves with edits and collaborators. Deleting the marked text orphans the thread, which then shows as "on
  deleted text". Comments generalise to `comment.document_id`, with exactly one of issue and document set.
- **Version history is snapshots of the Yjs state** in `rich_doc_version` (D27). The collab service takes one after 5
  idle minutes following edits, and at most one every 30 minutes while editing goes on. Snapshots are kept for a year,
  with the last 50 always kept. Restoring writes the old content back as a new edit, so it can be undone and syncs to
  everyone.
- **The body stays in `rich_doc`** as `document:<id>:body`, like issue descriptions. The worker writes a markdown copy
  to `document.content_md`, which search and export read.

## Consequences

- A document tree can't be shared differently below its root. Sharing one page alone means moving it to its own tree.
- Moving a large subtree rewrites every page in it. Five levels and normal document counts keep this small.
- The sync schema version goes up with the new models; open clients reload once.
- Public pages (D21) are rendered from the Yjs body on the server, outside the sync engine, and only for documents
  every workspace member can see.
- Retention follows D19: documents deleted more than 30 days ago are purged by `maintenance.prune`, with their
  `rich_doc`, versions and comments.
