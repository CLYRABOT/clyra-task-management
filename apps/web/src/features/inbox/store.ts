/**
 * Inbox display options, tab and filters, kept in localStorage so a reload keeps them. Read back
 * through Zod; anything that doesn't parse takes its default.
 */
import { Store, useSelector } from "@tanstack/react-store";
import { z } from "zod";
import { INBOX_FACETS, INBOX_TABS, type InboxFilters, type InboxTab } from "./model/filters.ts";

export type InboxView = {
  showSnoozed: boolean;
  unreadFirst: boolean;
  unreadOnly: boolean;
  /** Priority and Other tabs; off shows every notification in one list. */
  tabs: boolean;
  tab: InboxTab;
  filters: InboxFilters;
  /** Row properties: the issue's status and priority icons. */
  showStatus: boolean;
  showPriority: boolean;
};

const DEFAULT_VIEW: InboxView = {
  showSnoozed: false,
  unreadFirst: false,
  unreadOnly: false,
  tabs: true,
  tab: "priority",
  filters: {},
  showStatus: true,
  showPriority: true,
};
const KEY = "clyra.inbox.view";

const filtersSchema = z.partialRecord(z.enum(INBOX_FACETS), z.array(z.string()));

const viewSchema = z.object({
  showSnoozed: z.boolean().catch(DEFAULT_VIEW.showSnoozed),
  unreadFirst: z.boolean().catch(DEFAULT_VIEW.unreadFirst),
  unreadOnly: z.boolean().catch(DEFAULT_VIEW.unreadOnly),
  tabs: z.boolean().catch(DEFAULT_VIEW.tabs),
  tab: z.enum(INBOX_TABS).catch(DEFAULT_VIEW.tab),
  filters: filtersSchema.catch(DEFAULT_VIEW.filters),
  showStatus: z.boolean().catch(DEFAULT_VIEW.showStatus),
  showPriority: z.boolean().catch(DEFAULT_VIEW.showPriority),
});

function load(): InboxView {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    return raw ? viewSchema.parse(JSON.parse(raw)) : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

const inboxView = new Store<InboxView>(load());

export function useInboxView(): InboxView {
  return useSelector(inboxView, (s) => s);
}

export function setInboxView(patch: Partial<InboxView>) {
  inboxView.setState((s) => ({ ...s, ...patch }));
  try {
    localStorage.setItem(KEY, JSON.stringify(inboxView.state));
  } catch {
    // Private mode or a full quota: the option still applies for this session.
  }
}
