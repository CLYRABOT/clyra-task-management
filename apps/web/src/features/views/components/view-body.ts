import type { SyncedView, ViewFilterGroup } from "@clyra/domain";
import type { ReactNode } from "react";

/** What the view page hands each kind's body. */
export type ViewBodyProps = {
  view: SyncedView;
  /** Temporary filters (from `?f=`). */
  temp: ViewFilterGroup;
  /** Replace them; null clears. */
  setTemp: (next: ViewFilterGroup | null) => void;
  canEdit: boolean;
  /** Names the temporary condition at this index. */
  describe: (index: number) => string;
  meta: {
    node: ReactNode;
    workspaceKey: string;
    onQuickFilter: (field: string, value: string) => void;
  };
};
