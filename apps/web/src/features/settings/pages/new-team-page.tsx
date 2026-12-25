/**
 * "Create a new team", opened from Settings → Teams. Icon, name and the identifier that prefixes
 * the team's issues (suggested from the name until you edit it), plus access, time zone and a team
 * to copy settings from (Batch 3 T19). A parent team comes with sub-teams (T20).
 */
import { canCreateTeam, createTeamSchema, suggestTeamKey } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import {
  SelectPicker,
  TeamIcon,
  TeamPreview,
  useMyTeams,
  useTeams,
} from "#/features/issues/index.ts";
import { ProjectIconPicker } from "#/features/projects/index.ts";
import { ApiError, api } from "#/shared/lib/api.ts";
import { browserTimeZone, timeZoneOptions } from "#/shared/lib/time-zones.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const NO_COPY = "none";

/** One labelled row of a settings card: text on the left, the control on the right. */
function Row({
  label,
  hint,
  htmlFor,
  labelId,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  labelId?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="min-w-0">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-[13px] font-medium">
            {label}
          </Label>
        ) : (
          <p id={labelId} className="text-[13px] font-medium">
            {label}
          </p>
        )}
        {hint && <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
      </div>
      <div className="divide-y rounded-xl border bg-subtle/30">{children}</div>
    </section>
  );
}

export function NewTeamPage() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const teams = useTeams(workspace.id);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [icon, setIcon] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>("#5E6AD2");
  const [isPrivate, setPrivate] = useState(false);
  const [timeZone, setTimeZone] = useState(browserTimeZone);
  const [copyFrom, setCopyFrom] = useState(NO_COPY);
  const [parentTeam, setParentTeam] = useState(NO_COPY);
  const me = useMe();
  // A sub-team's creator must be on its parent, and Community nests one level (T20).
  const parents = useMyTeams(workspace.id, me.user.id).filter((t) => !t.parentId && !t.retiredAt);
  const parentPrivate = teams.find((t) => t.id === parentTeam)?.private ?? false;
  const parentId = useId();
  const [errors, setErrors] = useState<{ name?: string; key?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const keyId = useId();
  const accessId = useId();
  const zoneId = useId();
  const copyId = useId();
  const zones = useMemo(() => timeZoneOptions(timeZone), [timeZone]);
  const shownKey = keyEdited ? key : suggestTeamKey(name);
  const back = () => window.history.back();

  if (!canCreateTeam(workspace.role, workspace.features))
    return (
      <div className="mx-auto max-w-2xl px-5 py-12 text-[13px] text-muted-foreground">
        {workspace.role === "guest"
          ? "Guests can't create teams."
          : "Only workspace admins can create teams in this workspace."}
      </div>
    );

  const submit = async () => {
    const parsed = createTeamSchema.safeParse({
      name,
      key: shownKey,
      icon,
      color,
      private: isPrivate || parentPrivate,
      timeZone,
      copyFromTeamId: copyFrom === NO_COPY ? null : copyFrom,
      parentId: parentTeam === NO_COPY ? null : parentTeam,
    });
    if (!parsed.success) {
      const out: typeof errors = {};
      for (const i of parsed.error.issues) {
        const field = i.path[0];
        if (field === "name" || field === "key") out[field] ??= i.message;
        else out.form ??= i.message;
      }
      return setErrors(out);
    }
    setBusy(true);
    try {
      await api(`/api/v1/workspaces/${workspace.id}/teams`, { body: parsed.data });
      void navigate({
        to: "/$workspace/settings/teams/$teamKey",
        params: { workspace: workspace.urlKey, teamKey: parsed.data.key },
      });
    } catch (e) {
      if (e instanceof ApiError && e.field === "key") setErrors({ key: e.message });
      else setErrors({ form: e instanceof ApiError ? e.message : "Couldn't create the team" });
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="px-4 pt-4">
        <Button variant="secondary" size="sm" className="rounded-full" onClick={back}>
          <ChevronLeft aria-hidden="true" /> Back
        </Button>
      </div>
      <form
        className="mx-auto flex w-full max-w-2xl flex-col gap-10 px-5 pt-8 pb-12"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Create a new team</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Create a new team to manage separate cycles, workflows, and notifications.
          </p>
        </div>

        <div className="divide-y rounded-xl border bg-subtle/30">
          <Row label="Icon & Name" htmlFor={nameId}>
            <div className="flex w-full max-w-72 flex-col gap-1">
              <div className="flex items-center">
                <ProjectIconPicker
                  label="Team icon"
                  icon={icon}
                  color={color}
                  onChange={(next) => {
                    setIcon(next.icon);
                    setColor(next.color);
                  }}
                >
                  <button
                    type="button"
                    aria-label="Team icon"
                    className="flex size-8 shrink-0 items-center justify-center rounded-l-md border border-r-0 bg-muted/50 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <TeamIcon
                      team={{ key: shownKey || "T", icon, color }}
                      className="size-4 text-[10px]"
                    />
                  </button>
                </ProjectIconPicker>
                <Input
                  id={nameId}
                  value={name}
                  placeholder="e.g. Engineering"
                  maxLength={48}
                  aria-invalid={!!errors.name}
                  className="h-8 rounded-l-none text-[13px]"
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors((x) => ({ ...x, name: undefined }));
                  }}
                />
              </div>
              {errors.name && <p className="text-[12px] text-destructive">{errors.name}</p>}
            </div>
          </Row>
          <Row
            label="Identifier"
            hint={`Used as a prefix for team issues (e.g. ${shownKey || "ENG"}-123)`}
            htmlFor={keyId}
          >
            <div className="flex w-full max-w-72 flex-col gap-1">
              <Input
                id={keyId}
                value={shownKey}
                placeholder="e.g. ENG"
                maxLength={5}
                aria-invalid={!!errors.key}
                className="h-8 font-mono text-[13px] uppercase"
                onChange={(e) => {
                  setKey(e.target.value.toUpperCase());
                  setKeyEdited(true);
                  setErrors((x) => ({ ...x, key: undefined }));
                }}
              />
              {errors.key && <p className="text-[12px] text-destructive">{errors.key}</p>}
            </div>
          </Row>
        </div>

        <Section
          title="Team access"
          description="Control who can access the team and its content. Private teams are visible only to team members and workspace admins."
        >
          <Row label="Team access" labelId={accessId}>
            <Select
              value={isPrivate ? "private" : "public"}
              onValueChange={(v) => setPrivate(v === "private")}
            >
              <SelectTrigger aria-labelledby={accessId} className="w-56 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="public">
                  <span className="font-medium">Public</span>
                  <span className="text-muted-foreground">to workspace</span>
                </SelectItem>
                <SelectItem value="private">
                  <span className="font-medium">Private</span>
                  <span className="text-muted-foreground">to team members</span>
                </SelectItem>
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section
          title="Timezone"
          description="Used for team schedules, dates, and cycle start times."
        >
          <Row label="Timezone" labelId={zoneId}>
            <Select value={timeZone} onValueChange={setTimeZone}>
              <SelectTrigger aria-labelledby={zoneId} className="w-80 max-w-full text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-80">
                {zones.map((z) => (
                  <SelectItem key={z.value} value={z.value}>
                    {z.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section
          title="Team hierarchy"
          description="Make it a sub-team. Its members must be on the parent team, and a private parent keeps it private."
        >
          <Row label="Parent team" labelId={parentId}>
            <SelectPicker
              searchPlaceholder="Search teams…"
              label="Parent team"
              aria-labelledby={parentId}
              className="w-56"
              value={parentTeam}
              onChange={setParentTeam}
              options={[
                { value: NO_COPY, label: "No parent team" },
                ...parents.map((t) => ({
                  value: t.id,
                  label: t.name,
                  keywords: [t.key],
                  suffix: t.key,
                  icon: <TeamIcon team={t} />,
                  preview: <TeamPreview team={t} />,
                })),
              ]}
            />
          </Row>
        </Section>

        <Section
          title="Copy settings from existing team"
          description="Copy workflows, labels, cycle and team settings from another team. Team members aren't copied."
        >
          <Row label="Copy from team" labelId={copyId}>
            <SelectPicker
              searchPlaceholder="Search teams…"
              label="Copy from team"
              aria-labelledby={copyId}
              className="w-56"
              value={copyFrom}
              onChange={setCopyFrom}
              options={[
                { value: NO_COPY, label: "Don't copy" },
                ...teams.map((t) => ({
                  value: t.id,
                  label: t.name,
                  keywords: [t.key],
                  suffix: t.key,
                  icon: <TeamIcon team={t} />,
                  preview: <TeamPreview team={t} />,
                })),
              ]}
            />
          </Row>
        </Section>

        {errors.form && <p className="text-[13px] text-destructive">{errors.form}</p>}
        <div className="flex justify-end">
          <Button type="submit" className="rounded-full" disabled={busy || !name.trim()}>
            Create team
          </Button>
        </div>
      </form>
    </div>
  );
}
