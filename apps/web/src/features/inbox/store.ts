/**
 * Inbox display options, kept in localStorage so a reload keeps them. Read back through Zod;
 * anything that doesn't parse takes its default.
 */
import { NOTIFICATION_CATEGORIES } from "@clyra/domain";
import { Store, useSelector } from "@tanstack/react-store";
import { z } from "zod";
import type { InboxFilter } from "./model/rows.ts";

export type InboxView = { showSnoozed: boolean; unreadFirst: boolean; filter: InboxFilter };

const DEFAULT_VIEW: InboxView = { showSnoozed: false, unreadFirst: false, filter: "all" };
const KEY = "clyra.inbox.view";

const viewSchema = z.object({
  showSnoozed: z.boolean().catch(DEFAULT_VIEW.showSnoozed),
  unreadFirst: z.boolean().catch(DEFAULT_VIEW.unreadFirst),
  filter: z.enum(["all", ...NOTIFICATION_CATEGORIES]).catch(DEFAULT_VIEW.filter),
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
