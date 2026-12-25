/** Settings → Issues → SLAs: the workspace switch, the work week, and the ordered rules. */
import {
  defaultSlaRules,
  newId,
  type SlaRule,
  type UpdateSlaSettingsInput,
  WORK_WEEK_LABELS,
  WORK_WEEKS,
  type WorkWeek,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DragGrip, SlaRuleCard, SlaRuleEditor } from "../components/sla-rules.tsx";
import {
  type SlaSettings,
  saveSlaRules,
  slaSettingsQuery,
  updateSlaSettings,
} from "../data/slas.ts";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Couldn't save");

const blankRule = (): SlaRule => ({
  id: newId(),
  when: {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field: "priority", op: "is", values: ["1"] }],
  },
  action: "add",
  duration: "24h",
  start: "escalation",
});

export function SlasSettingsPage() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const query = useQuery(slaSettingsQuery(workspace.id));
  const settings = query.data;
  const store = (next: SlaSettings) =>
    queryClient.setQueryData(slaSettingsQuery(workspace.id).queryKey, next);

  const saveSettings = useMutation({
    mutationFn: (patch: UpdateSlaSettingsInput) => updateSlaSettings(workspace.id, patch),
    onSuccess: async (next) => {
      store(next);
      // The switch and work week also travel on /me, for the issue pages.
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const saveRules = useMutation({
    mutationFn: (rules: SlaRule[]) => saveSlaRules(workspace.id, rules),
    onSuccess: store,
    onError: (e) => toast.error(errorText(e)),
  });

  // The rule being edited (an id from the list) or added ("new").
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rules = settings?.rules ?? [];

  const commit = (next: SlaRule[]) => saveRules.mutate(next, { onSuccess: () => setEditing(null) });
  const move = (id: string, beforeId: string) => {
    if (id === beforeId) return;
    const moving = rules.find((r) => r.id === id);
    if (!moving) return;
    const rest = rules.filter((r) => r.id !== id);
    const at = rest.findIndex((r) => r.id === beforeId);
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    // Show the new order at once; the save confirms it (or the error puts it back).
    store({ ...(settings as SlaSettings), rules: rest });
    saveRules.mutate(rest, { onError: () => void query.refetch() });
  };

  return (
    <SettingsFrame
      title="SLAs"
      description="Service-level agreements (SLAs) automatically apply deadlines to issues when they match predefined parameters. While often used to define response times to customer issues, they can also be used to define internal standards for bug and time-sensitive issue resolution."
    >
      {!settings ? (
        <Skeleton className="h-32 w-full rounded-lg" />
      ) : (
        <div className="divide-y rounded-lg border">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <label htmlFor="sla-enabled" className="text-[13px] font-medium">
                Enable SLAs
              </label>
              <p className="text-[12px] text-muted-foreground">
                {admin
                  ? "Workspace-wide access to issue SLA rules and notifications"
                  : "Only workspace owners and admins can change SLA settings."}
              </p>
            </div>
            <Switch
              id="sla-enabled"
              checked={settings.enabled}
              disabled={!admin || saveSettings.isPending}
              onCheckedChange={(enabled) => saveSettings.mutate({ enabled })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <span id="sla-work-week" className="text-[13px] font-medium">
                Work week
              </span>
              <p className="text-[12px] text-muted-foreground">
                Used to determine business day SLAs
              </p>
            </div>
            <Select
              value={settings.workWeek}
              disabled={!admin || saveSettings.isPending}
              onValueChange={(v) => saveSettings.mutate({ workWeek: v as WorkWeek })}
            >
              <SelectTrigger aria-labelledby="sla-work-week" className="w-32 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {WORK_WEEKS.map((w) => (
                  <SelectItem key={w} value={w}>
                    {WORK_WEEK_LABELS[w]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {settings?.enabled && (
        <SettingsSection
          title="Rules"
          description="Use rules to automatically add or remove SLAs based on filters. The first rule that matches an issue applies."
          actions={
            admin && (
              <Button
                variant="outline"
                size="sm"
                disabled={editing !== null}
                onClick={() => setEditing("new")}
              >
                Add rule
              </Button>
            )
          }
        >
          <ol aria-label="SLA rules" className="flex flex-col gap-3">
            {rules.map((rule) =>
              editing === rule.id ? (
                <li key={rule.id}>
                  <SlaRuleEditor
                    initial={rule}
                    busy={saveRules.isPending}
                    onCancel={() => setEditing(null)}
                    onSave={(next) => commit(rules.map((r) => (r.id === rule.id ? next : r)))}
                  />
                </li>
              ) : (
                <li
                  key={rule.id}
                  draggable={admin && editing === null}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", rule.id);
                    setDragging(rule.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  onDragOver={(e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    if (over !== rule.id) setOver(rule.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging) move(dragging, rule.id);
                    setDragging(null);
                    setOver(null);
                  }}
                  className={cn(
                    "rounded-lg transition-opacity",
                    dragging === rule.id && "opacity-50",
                    over === rule.id && dragging !== rule.id && "ring-2 ring-primary/30",
                  )}
                >
                  <SlaRuleCard
                    rule={rule}
                    editable={admin && editing === null}
                    onEdit={() => setEditing(rule.id)}
                    onDelete={() => commit(rules.filter((r) => r.id !== rule.id))}
                    dragHandle={admin ? <DragGrip label="Drag to reorder" /> : undefined}
                  />
                </li>
              ),
            )}
            {editing === "new" && (
              <li>
                <SlaRuleEditor
                  initial={blankRule()}
                  busy={saveRules.isPending}
                  onCancel={() => setEditing(null)}
                  onSave={(rule) => commit([...rules, rule])}
                />
              </li>
            )}
            {rules.length === 0 && editing !== "new" && (
              <li className="rounded-lg border border-dashed px-4 py-8 text-center text-[13px] text-muted-foreground">
                <p>No rules yet. Add one to give matching issues a deadline automatically.</p>
                {admin && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    disabled={saveRules.isPending}
                    onClick={() => saveRules.mutate(defaultSlaRules(newId))}
                  >
                    Add default rules
                  </Button>
                )}
              </li>
            )}
          </ol>
        </SettingsSection>
      )}
    </SettingsFrame>
  );
}
