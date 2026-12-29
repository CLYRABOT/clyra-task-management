/**
 * A team's workflow: its statuses, grouped by type in workflow order. Statuses can be renamed,
 * recoloured, added to a type, and deleted (their issues move to a status you pick).
 */
import {
  type SyncedTeam,
  type SyncedWorkflowState,
  WORKFLOW_STATE_TYPES,
  type WorkflowStateType,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { ColorPicker } from "@clyra/ui/components/color-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { toast } from "@clyra/ui/components/sonner";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  createWorkflowState,
  deleteWorkflowState,
  SelectPicker,
  StatePreview,
  updateWorkflowState,
  useWorkflowStates,
} from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { WorkflowStateIcon } from "#/shared/components/status-icon.tsx";
import { STATE_TYPE_NAMES } from "#/shared/constants/workflow-states.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";

const TYPE_META: Record<WorkflowStateType, { hint: string; color: string }> = {
  triage: { hint: "New issues waiting to be reviewed.", color: "#fc7840" },
  backlog: { hint: "Ideas and work not planned yet.", color: "#95a2b3" },
  unstarted: { hint: "Planned work nobody has started.", color: "#e2e2e2" },
  started: { hint: "Work in progress.", color: "#f2c94c" },
  completed: { hint: "Done. Issues here count as finished.", color: "#5e6ad2" },
  canceled: { hint: "Won't be done.", color: "#95a2b3" },
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function TeamWorkflowPage({ teamKey }: { teamKey: string }) {
  return (
    <TeamSettingsFrame teamKey={teamKey}>
      {(team, can) => <Workflow team={team} canManage={can.settings} />}
    </TeamSettingsFrame>
  );
}

function Workflow({ team, canManage }: { team: SyncedTeam; canManage: boolean }) {
  const workspace = useCurrentWorkspace();
  const states = useWorkflowStates(team.id);
  const [adding, setAdding] = useState<WorkflowStateType | null>(null);
  const [deleting, setDeleting] = useState<SyncedWorkflowState | null>(null);
  const run = (p: Promise<unknown>) => void p.catch((e) => toast.error(errorText(e)));
  const types = WORKFLOW_STATE_TYPES.filter(
    (t) => t !== "triage" || states.some((s) => s.type === "triage"),
  );

  return (
    <>
      {types.map((type) => {
        const rows = states.filter((s) => s.type === type).sort((a, b) => a.position - b.position);
        const meta = { ...TYPE_META[type], title: STATE_TYPE_NAMES[type] };
        return (
          <SettingsSection
            key={type}
            title={meta.title}
            description={meta.hint}
            actions={
              // Triage statuses come with triage itself (IS54); an old one can still be renamed.
              canManage &&
              type !== "triage" && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Add ${meta.title.toLowerCase()} status`}
                  onClick={() => setAdding(type)}
                >
                  <Plus aria-hidden="true" />
                </Button>
              )
            }
          >
            <ul aria-label={`${meta.title} statuses`} className="divide-y rounded-lg border">
              {rows.map((s) => (
                <li key={s.id} className="group flex h-11 items-center gap-2 px-3 text-[13px]">
                  {canManage ? (
                    <ColorPicker
                      value={s.color}
                      label={`Colour of ${s.name}`}
                      onChange={(color) => run(updateWorkflowState(workspace.id, s.id, { color }))}
                    />
                  ) : (
                    <span className="flex size-6 items-center justify-center" />
                  )}
                  <WorkflowStateIcon type={s.type} color={s.color} />
                  <NameInput
                    value={s.name}
                    disabled={!canManage}
                    onSave={(name) => run(updateWorkflowState(workspace.id, s.id, { name }))}
                  />
                  {canManage && (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Delete ${s.name}`}
                      className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      // Every category keeps a status: the close rules and reports need one.
                      disabled={rows.length <= 1 && type !== "triage"}
                      title={
                        rows.length <= 1 && type !== "triage"
                          ? "Add another status of this kind before deleting this one"
                          : undefined
                      }
                      onClick={() => setDeleting(s)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </li>
              ))}
              {adding === type && (
                <NewStatusRow
                  type={type}
                  onDone={() => setAdding(null)}
                  onCreate={(name, color) =>
                    createWorkflowState(workspace.id, { teamId: team.id, name, type, color })
                  }
                />
              )}
              {rows.length === 0 && adding !== type && (
                <li className="px-4 py-3 text-[13px] text-muted-foreground">No statuses.</li>
              )}
            </ul>
          </SettingsSection>
        );
      })}
      <DeleteStatusDialog
        state={deleting}
        states={states}
        onClose={() => setDeleting(null)}
        onDelete={(id, replacement) => run(deleteWorkflowState(workspace.id, id, replacement))}
      />
    </>
  );
}

function NameInput({
  value,
  disabled,
  onSave,
}: {
  value: string;
  disabled: boolean;
  onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [prev, setPrev] = useState(value);
  // A rename from elsewhere (sync) replaces the draft.
  if (prev !== value) {
    setPrev(value);
    setDraft(value);
  }
  return (
    <input
      aria-label="Status name"
      value={draft}
      disabled={disabled}
      maxLength={32}
      className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 outline-none enabled:hover:border-border focus-visible:border-border focus-visible:ring-2 focus-visible:ring-ring/50"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (!next) setDraft(value);
        else if (next !== value) onSave(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function NewStatusRow({
  type,
  onDone,
  onCreate,
}: {
  type: WorkflowStateType;
  onDone: () => void;
  onCreate: (name: string, color: string) => Promise<unknown>;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(TYPE_META[type].color);
  const submit = () => {
    if (!name.trim()) return onDone();
    onCreate(name.trim(), color)
      .then(onDone)
      .catch((e) => toast.error(errorText(e)));
  };
  return (
    <li className="flex h-11 items-center gap-2 bg-subtle/60 px-3 text-[13px]">
      <ColorPicker value={color} onChange={setColor} label="Status colour" />
      <WorkflowStateIcon type={type} color={color} />
      <input
        aria-label="New status name"
        placeholder="Status name"
        value={name}
        maxLength={32}
        // biome-ignore lint/a11y/noAutofocus: the row opens to be typed into
        autoFocus
        className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") onDone();
        }}
      />
      <Button size="xs" onClick={submit}>
        Add
      </Button>
      <Button size="xs" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </li>
  );
}

function DeleteStatusDialog({
  state,
  states,
  onClose,
  onDelete,
}: {
  state: SyncedWorkflowState | null;
  states: SyncedWorkflowState[];
  onClose: () => void;
  onDelete: (id: string, replacementId: string) => void;
}) {
  const others = states.filter((s) => s.id !== state?.id);
  const [replacement, setReplacement] = useState("");
  const fallback = others.find((s) => s.type === state?.type)?.id ?? others[0]?.id ?? "";
  const target = replacement && others.some((s) => s.id === replacement) ? replacement : fallback;
  return (
    <Dialog
      open={!!state}
      onOpenChange={(o) => {
        if (!o) {
          setReplacement("");
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete “{state?.name}”?</DialogTitle>
          <DialogDescription>Issues in this status move to the one you pick.</DialogDescription>
        </DialogHeader>
        <SelectPicker
          searchPlaceholder="Search statuses…"
          label="Move issues to"
          className="w-full"
          value={target || null}
          onChange={setReplacement}
          options={others.map((s) => ({
            value: s.id,
            label: s.name,
            icon: <WorkflowStateIcon type={s.type} color={s.color} />,
            preview: <StatePreview state={s} states={states} />,
          }))}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!target}
            onClick={() => {
              if (state && target) onDelete(state.id, target);
              setReplacement("");
              onClose();
            }}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
