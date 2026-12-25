/** The icon for a favorite: the entity's own icon, or the one its page uses in the sidebar. */
import { Box, CircleDot, FileText, Layers, RefreshCw, Target, UserRound } from "lucide-react";
import { ProjectIcon } from "#/features/issues/index.ts";
import { ViewIcon } from "#/features/views/index.ts";
import type { FavoriteIconSpec } from "../data/use-favorite-entry.ts";

const cls = "size-3.5 shrink-0";

export function FavoriteIcon({ spec }: { spec: FavoriteIconSpec }) {
  switch (spec.kind) {
    case "issue":
      return <CircleDot className={cls} aria-hidden="true" />;
    case "project":
      return <ProjectIcon project={spec} className={cls} />;
    case "initiative":
      return spec.icon ? (
        <ProjectIcon project={spec} className={cls} />
      ) : (
        <Target
          className={cls}
          aria-hidden="true"
          style={{ color: spec.color ?? "var(--muted-foreground)" }}
        />
      );
    case "cycle":
      return <RefreshCw className={cls} aria-hidden="true" />;
    case "team_issues":
      if (spec.view === "active") return <CircleDot className={cls} aria-hidden="true" />;
      if (spec.view === "backlog")
        return (
          <span
            aria-hidden="true"
            className="size-3.5 shrink-0 rounded-full border-[1.5px] border-dashed border-current opacity-80"
          />
        );
      return <Layers className={cls} aria-hidden="true" />;
    case "document":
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
    case "view":
      return (
        <ViewIcon
          view={{ kind: spec.viewKind, icon: spec.icon, color: spec.color }}
          className="size-3.5"
        />
      );
    case "page":
      if (spec.view === "projects") return <Box className={cls} aria-hidden="true" />;
      if (spec.view === "initiatives") return <Target className={cls} aria-hidden="true" />;
      return <UserRound className={cls} aria-hidden="true" />;
  }
}
