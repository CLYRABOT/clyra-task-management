/**
 * "Create a new team", opened from Settings → Teams. Name, icon and colour, and the identifier
 * that prefixes the team's issues (suggested from the name until you edit it).
 */
import { canCreateTeam, suggestTeamKey, teamSchema } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { COLOR_SWATCHES, ColorPicker } from "@clyra/ui/components/color-picker";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useId, useState } from "react";
import { EmojiPicker, TeamIcon } from "#/features/issues/index.ts";
import { ApiError, api } from "#/shared/lib/api.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function NewTeamPage() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [icon, setIcon] = useState<string | null>(null);
  const [color, setColor] = useState<string>(COLOR_SWATCHES[6] ?? "#4f46e5");
  const [errors, setErrors] = useState<{ name?: string; key?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const keyId = useId();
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
    const parsed = teamSchema.safeParse({ name, key: shownKey, icon, color });
    if (!parsed.success) {
      const out: typeof errors = {};
      for (const i of parsed.error.issues) {
        const field = i.path[0];
        if (field === "name" || field === "key") out[field] ??= i.message;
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
        className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-5 pt-8 pb-12"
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
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <Label htmlFor={nameId} className="text-[13px] font-medium">
              Icon & Name
            </Label>
            <div className="flex w-full max-w-72 flex-col gap-1">
              <div className="flex items-center gap-1">
                <ColorPicker value={color} onChange={setColor} label="Team colour" />
                <EmojiPicker label="Team icon" onPick={(e) => setIcon(e.emoji ?? null)}>
                  <button
                    type="button"
                    aria-label="Team icon"
                    className="flex size-8 shrink-0 items-center justify-center rounded-md border outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <TeamIcon
                      team={{ key: shownKey || "T", icon, color }}
                      className="size-5 text-[11px]"
                    />
                  </button>
                </EmojiPicker>
                <Input
                  id={nameId}
                  value={name}
                  placeholder="e.g. Engineering"
                  maxLength={48}
                  aria-invalid={!!errors.name}
                  className="h-8 text-[13px]"
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors((x) => ({ ...x, name: undefined }));
                  }}
                />
              </div>
              {errors.name && <p className="text-[12px] text-destructive">{errors.name}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <Label htmlFor={keyId} className="text-[13px] font-medium">
                Identifier
              </Label>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Used as a prefix for team issues (e.g. {shownKey || "ENG"}-123)
              </p>
            </div>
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
          </div>
        </div>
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
