/**
 * The local replica: server-confirmed rows per model, mirrored into TanStack DB collections.
 * Deltas always apply to confirmed rows, never to optimistic state; TanStack DB keeps optimistic
 * changes in its own layer on top (spike lesson 3). Pure logic: no network, testable in Node.
 */
import type { BootstrapLine, SyncAction, SyncModel } from "@clyra/domain";
import { teamIdOfGroup } from "@clyra/domain";

export type Row = { id: string } & Record<string, unknown>;

/** Models kept in the local store. issue_history is lazy and fetched per issue. */
export const STORED_MODELS = [
  "team",
  "team_member",
  "team_resource",
  "workflow_state",
  "user",
  "label",
  "issue",
  "issue_label",
  "issue_relation",
  "issue_reaction",
  "comment",
  "comment_reaction",
  "project",
  "project_milestone",
  "project_dependency",
  "project_label",
  "project_update",
  "project_update_reaction",
  "cycle",
  "initiative",
  "initiative_parent",
  "initiative_project",
  "initiative_update",
  "initiative_update_reaction",
  "favorite",
  "favorite_folder",
  "subscription",
  "team_notification_setting",
  "notification",
  "document",
  "document_member",
  "document_view",
  "document_pin",
  "reminder",
  "view",
  "view_subscription",
] as const satisfies readonly SyncModel[];
export type StoredModel = (typeof STORED_MODELS)[number];

const isStored = (m: string): m is StoredModel => (STORED_MODELS as readonly string[]).includes(m);

/** The subset of a TanStack DB sync adapter the replica writes through. */
export type Writer = {
  begin: (opts?: { snapshot?: boolean }) => void;
  write: (msg: { type: "insert" | "update"; value: Row } | { type: "delete"; key: string }) => void;
  commit: () => unknown;
  markReady: () => void;
};

export type WriteMsg = Parameters<Writer["write"]>[0];

/**
 * Hears every confirmed change, for the local database: `reset` after a full snapshot replaced
 * everything, `changed` for each model's batch otherwise.
 */
export type ReplicaListener = {
  reset(): void;
  changed(model: StoredModel, msgs: WriteMsg[]): void;
};
type Batches = Map<StoredModel, WriteMsg[]>;
const push = (b: Batches, m: StoredModel, msg: WriteMsg) => {
  const list = b.get(m);
  if (list) list.push(msg);
  else b.set(m, [msg]);
};

export class Replica {
  readonly rows = new Map<StoredModel, Map<string, Row>>(STORED_MODELS.map((m) => [m, new Map()]));
  private writers = new Map<StoredModel, Writer>();
  private ready = false;
  listener: ReplicaListener | null = null;

  /** A collection started syncing (again): hand it everything we have. */
  attach(model: StoredModel, writer: Writer) {
    this.writers.set(model, writer);
    if (this.ready) this.publishSnapshot(model);
  }

  detach(model: StoredModel, writer: Writer) {
    if (this.writers.get(model) === writer) this.writers.delete(model);
  }

  private publishSnapshot(model: StoredModel) {
    const w = this.writers.get(model);
    if (!w) return;
    w.begin({ snapshot: true });
    for (const row of this.rows.get(model)?.values() ?? []) w.write({ type: "insert", value: row });
    w.commit();
    w.markReady();
  }

  /**
   * Load a bootstrap. A full bootstrap replaces everything; a partial one (`teams`) replaces only
   * those teams' rows and leaves the rest alone.
   */
  loadSnapshot(lines: BootstrapLine[], teams?: string[]) {
    const incoming = new Map<StoredModel, Map<string, Row>>(
      STORED_MODELS.map((m) => [m, new Map()]),
    );
    for (const l of lines) {
      if ("m" in l && isStored(l.m)) incoming.get(l.m)?.set(String(l.d.id), l.d as Row);
    }
    if (!teams) {
      for (const m of STORED_MODELS) this.rows.set(m, incoming.get(m) ?? new Map());
      this.ready = true;
      this.listener?.reset();
      for (const m of STORED_MODELS) this.publishSnapshot(m);
      return;
    }
    this.dropTeams(teams);
    const batches: Batches = new Map();
    for (const [m, rows] of incoming) {
      for (const row of rows.values()) {
        const existed = this.rows.get(m)?.has(row.id);
        this.rows.get(m)?.set(row.id, row);
        push(batches, m, { type: existed ? "update" : "insert", value: row });
      }
    }
    for (const [m, msgs] of batches) this.emit(m, msgs);
  }

  /** Apply server actions in order. Returns the models that changed. */
  apply(actions: SyncAction[]): Set<StoredModel> {
    const batches: Batches = new Map();
    const removedIssues = new Set<string>();
    const removedProjects = new Set<string>();
    for (const a of actions) {
      if (!isStored(a.model)) continue;
      const table = this.rows.get(a.model);
      if (!table) continue;
      const existing = table.get(a.modelId);
      if (a.action === "I") {
        const row = { ...(a.data ?? {}), id: a.modelId } as Row;
        table.set(a.modelId, row);
        push(batches, a.model, { type: existing ? "update" : "insert", value: row });
      } else if (a.action === "U") {
        // An update to a row we don't hold (lazy, or not visible) is ignored.
        if (!existing) continue;
        const row = { ...existing, ...(a.data ?? {}) } as Row;
        table.set(a.modelId, row);
        push(batches, a.model, { type: "update", value: row });
      } else if (a.action === "D" || a.action === "A") {
        if (!existing) continue;
        table.delete(a.modelId);
        push(batches, a.model, { type: "delete", key: a.modelId });
        if (a.model === "issue") removedIssues.add(a.modelId);
        if (a.model === "project") removedProjects.add(a.modelId);
      }
    }
    // Judged on the state at the END of the batch: a team move arrives as D then I of the same
    // issue (with its labels and relations re-sent), and must not lose or flicker them.
    this.cascade(removedIssues, batches);
    this.cascadeProjects(removedProjects, batches);
    for (const [m, msgs] of batches) this.emit(m, msgs);
    return new Set(batches.keys());
  }

  /** Lost access to teams: remove everything that belongs to them, then what hung off it. */
  dropTeams(teamIds: string[]) {
    if (teamIds.length === 0) return;
    const teams = new Set(teamIds);
    const batches: Batches = new Map();
    const removedIssues = new Set<string>();
    for (const m of [
      "team",
      "team_member",
      "team_resource",
      "workflow_state",
      "label",
      "cycle",
      "issue",
    ] as const) {
      const table = this.rows.get(m);
      for (const row of [...(table?.values() ?? [])]) {
        const teamId = m === "team" ? row.id : (row.teamId as string | null | undefined);
        if (!teamId || !teams.has(teamId)) continue;
        table?.delete(row.id);
        push(batches, m, { type: "delete", key: row.id });
        if (m === "issue") removedIssues.add(row.id);
      }
    }
    // Projects span teams: one goes when none of its teams is still held here.
    const projects = this.rows.get("project");
    const heldTeams = new Set(this.rows.get("team")?.keys() ?? []);
    const removedProjects = new Set<string>();
    for (const row of [...(projects?.values() ?? [])]) {
      const ids = (row.teamIds as string[] | undefined) ?? [];
      if (!ids.some((t) => teams.has(t)) || ids.some((t) => heldTeams.has(t))) continue;
      projects?.delete(row.id);
      push(batches, "project", { type: "delete", key: row.id });
      removedProjects.add(row.id);
    }
    this.cascade(removedIssues, batches);
    this.cascadeProjects(removedProjects, batches);
    for (const [m, msgs] of batches) this.emit(m, msgs);
  }

  /**
   * Remove what hung off projects no longer held: milestones, updates and their reactions go
   * with their project; a
   * dependency stays while either of its projects is still here.
   */
  private cascadeProjects(removed: Set<string>, batches: Batches) {
    if (removed.size === 0) return;
    const projects = this.rows.get("project") ?? new Map<string, Row>();
    const gone = (id: unknown) => removed.has(String(id)) && !projects.has(String(id));
    for (const m of ["project_milestone", "project_update", "project_update_reaction"] as const) {
      const table = this.rows.get(m);
      for (const row of [...(table?.values() ?? [])]) {
        if (!gone(row.projectId)) continue;
        table?.delete(row.id);
        push(batches, m, { type: "delete", key: row.id });
      }
    }
    const deps = this.rows.get("project_dependency");
    for (const row of [...(deps?.values() ?? [])]) {
      const touched = gone(row.projectId) || gone(row.blockedById);
      if (!touched || projects.has(String(row.projectId)) || projects.has(String(row.blockedById)))
        continue;
      deps?.delete(row.id);
      push(batches, "project_dependency", { type: "delete", key: row.id });
    }
  }

  /**
   * Remove rows that depended on issues no longer held locally:
   * - issue_label, issue_reaction, comment, comment_reaction: belong to their issue, so they go
   *   with it.
   * - issue_relation: the server sends a relation to BOTH issues' teams, so it stays while either
   *   side is still visible here, and goes once neither is.
   */
  private cascade(removedIssues: Set<string>, batches: Batches) {
    if (removedIssues.size === 0) return;
    const issues = this.rows.get("issue") ?? new Map<string, Row>();
    const gone = (id: unknown) => removedIssues.has(String(id)) && !issues.has(String(id));
    const present = (id: unknown) => issues.has(String(id));
    for (const model of ["issue_label", "issue_reaction", "comment", "comment_reaction"] as const) {
      const rows = this.rows.get(model);
      for (const row of [...(rows?.values() ?? [])]) {
        if (!gone(row.issueId)) continue;
        rows?.delete(row.id);
        push(batches, model, { type: "delete", key: row.id });
      }
    }
    const rels = this.rows.get("issue_relation");
    for (const row of [...(rels?.values() ?? [])]) {
      const touched = gone(row.issueId) || gone(row.relatedIssueId);
      if (!touched || present(row.issueId) || present(row.relatedIssueId)) continue;
      rels?.delete(row.id);
      push(batches, "issue_relation", { type: "delete", key: row.id });
    }
  }

  private emit(model: StoredModel, msgs: WriteMsg[]) {
    if (msgs.length) this.listener?.changed(model, msgs);
    const w = this.writers.get(model);
    if (!w || !this.ready || msgs.length === 0) return;
    w.begin();
    for (const msg of msgs) w.write(msg);
    w.commit();
  }

  get isReady() {
    return this.ready;
  }
}

/** Teams named by a list of sync groups. */
export const teamsOf = (groups: string[]) =>
  groups.map(teamIdOfGroup).filter((t): t is string => t !== null);
