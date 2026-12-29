/** The icon for a favorite: the entity's own icon, or the one its page uses in the sidebar. */
import { Box, CircleDot, FileText, Layers, RefreshCw, Target, UserRound } from "lucide-react";
import { ProjectIcon } from "#/features/issues/index.ts";
import { ViewIcon } from "#/features/views/index.ts";
import type { FavoriteIconSpec } from "../data/use-favorite-entry.ts";

const cls = "size-3.5 shrink-0";

type SpecOf<K extends FavoriteIconSpec["kind"]> = Extract<FavoriteIconSpec, { kind: K }>;

export function FavoriteIcon({ spec }: { spec: FavoriteIconSpec }) {
  switch (spec.kind) {
    case "issue":
      return <CircleDot className={cls} aria-hidden="true" />;
    case "project":
      return <ProjectIcon project={spec} className={cls} />;
    case "initiative":
      return <InitiativeIcon spec={spec} />;
    case "cycle":
      return <RefreshCw className={cls} aria-hidden="true" />;
    case "team_issues":
      return <TeamIssuesIcon view={spec.view} />;
    case "document":
      return <DocumentIcon spec={spec} />;
    case "view":
      return (
        <ViewIcon
          view={{ kind: spec.viewKind, icon: spec.icon, color: spec.color }}
          className="size-3.5"
        />
      );
    case "page":
      return <PageIcon view={spec.view} />;
  }
}

function InitiativeIcon({ spec }: { spec: SpecOf<"initiative"> }) {
  return spec.icon ? (
    <ProjectIcon project={spec} className={cls} />
  ) : (
    <Target
      className={cls}
      aria-hidden="true"
      style={{ color: spec.color ?? "var(--muted-foreground)" }}
    />
  );
}

function TeamIssuesIcon({ view }: { view: string }) {
  if (view === "active") return <CircleDot className={cls} aria-hidden="true" />;
  if (view === "backlog")
    return (
      <span
        aria-hidden="true"
        className="size-3.5 shrink-0 rounded-full border-[1.5px] border-dashed border-current opacity-80"
      />
    );
  return <Layers className={cls} aria-hidden="true" />;
}

function DocumentIcon({ spec }: { spec: SpecOf<"document"> }) {
  return spec.icon ? (
    <span
      aria-hidden="true"
      className="flex size-3.5 shrink-0 items-center justify-center text-[12px]"
    >
      {spec.icon}
    </span>
  ) : (
    <FileText className={cls} aria-hidden="true" />
  );
}

function PageIcon({ view }: { view: string }) {
  if (view === "projects") return <Box className={cls} aria-hidden="true" />;
  if (view === "initiatives") return <Target className={cls} aria-hidden="true" />;
  return <UserRound className={cls} aria-hidden="true" />;
}
