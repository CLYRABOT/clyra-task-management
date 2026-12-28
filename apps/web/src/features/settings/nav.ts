import {
  Bell,
  Building2,
  CircleDashed,
  FileText,
  Globe,
  KeyRound,
  LayoutGrid,
  type LucideIcon,
  Palette,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Tag,
  Tags,
  Target,
  Timer,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import type { CurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export type SettingsPath =
  | "/$workspace/settings"
  | "/$workspace/settings/profile"
  | "/$workspace/settings/preferences"
  | "/$workspace/settings/notifications"
  | "/$workspace/settings/account-security"
  | "/$workspace/settings/workspace"
  | "/$workspace/settings/members"
  | "/$workspace/settings/teams"
  | "/$workspace/settings/security"
  | "/$workspace/settings/audit-log"
  | "/$workspace/settings/issue-labels"
  | "/$workspace/settings/slas"
  | "/$workspace/settings/project-labels"
  | "/$workspace/settings/project-statuses"
  | "/$workspace/settings/initiatives"
  | "/$workspace/settings/cycles"
  | "/$workspace/settings/document-templates"
  | "/$workspace/settings/document-sharing";

type Role = CurrentWorkspace["role"];

export type SettingsNavItem = {
  to: SettingsPath;
  label: string;
  icon: LucideIcon;
  /** Extra words settings search matches, e.g. "invite" finds Members. */
  keywords: string[];
  visible?: (role: Role) => boolean;
};

export type SettingsNavGroup = { title: string | null; items: SettingsNavItem[] };

const admin = (role: Role) => role === "owner" || role === "admin";

/**
 * The settings sidebar, in order. Only pages that exist are listed; a page's task adds its entry
 * here. "Your teams" is built from the viewer's teams by the sidebar.
 */
export const SETTINGS_NAV: SettingsNavGroup[] = [
  {
    title: null,
    items: [
      {
        to: "/$workspace/settings",
        label: "Overview",
        icon: LayoutGrid,
        keywords: ["setup", "getting started", "version"],
      },
    ],
  },
  {
    title: "Issues",
    items: [
      {
        to: "/$workspace/settings/issue-labels",
        label: "Labels",
        icon: Tag,
        keywords: ["issue labels", "label groups", "tags"],
      },
      {
        to: "/$workspace/settings/slas",
        label: "SLAs",
        icon: Timer,
        keywords: ["sla", "service level", "deadline", "breach", "response time"],
        visible: (role) => role !== "guest",
      },
    ],
  },
  {
    title: "Projects",
    items: [
      {
        to: "/$workspace/settings/project-labels",
        label: "Labels",
        icon: Tags,
        keywords: ["project labels", "tags"],
      },
      {
        to: "/$workspace/settings/project-statuses",
        label: "Statuses",
        icon: CircleDashed,
        keywords: ["project statuses", "project status", "planned", "paused", "completed"],
      },
    ],
  },
  {
    title: "Features",
    items: [
      {
        to: "/$workspace/settings/initiatives",
        label: "Initiatives",
        icon: Target,
        keywords: ["initiatives", "turn off", "enable", "disable"],
        visible: (role) => role !== "guest",
      },
      {
        to: "/$workspace/settings/cycles",
        label: "Cycles",
        icon: RefreshCw,
        keywords: ["cycles", "sprints", "iterations"],
      },
      {
        to: "/$workspace/settings/document-templates",
        label: "Document templates",
        icon: FileText,
        keywords: ["document templates", "templates", "documents"],
        visible: (role) => role !== "guest",
      },
      {
        to: "/$workspace/settings/document-sharing",
        label: "Document sharing",
        icon: Globe,
        keywords: ["publish", "public links", "sharing", "documents", "web"],
        visible: admin,
      },
    ],
  },
  // No pages yet: the sidebar skips empty groups, so this shows up with its first integration.
  { title: "Integrations", items: [] },
  {
    title: "Administration",
    items: [
      {
        to: "/$workspace/settings/workspace",
        label: "Workspace",
        icon: Building2,
        keywords: ["name", "logo", "url", "delete workspace"],
        visible: admin,
      },
      {
        to: "/$workspace/settings/members",
        label: "Members",
        icon: Users,
        keywords: ["invite", "people", "roles", "suspend", "guests"],
        visible: admin,
      },
      {
        to: "/$workspace/settings/teams",
        label: "Teams",
        icon: UsersRound,
        keywords: ["create team", "private"],
        visible: admin,
      },
      {
        to: "/$workspace/settings/security",
        label: "Security",
        icon: ShieldCheck,
        keywords: ["login methods", "sign-in", "restrict", "google", "passkey"],
        visible: admin,
      },
      {
        to: "/$workspace/settings/audit-log",
        label: "Audit log",
        icon: ScrollText,
        keywords: ["events", "history", "logins"],
        visible: (role) => role === "owner",
      },
    ],
  },
  {
    title: "Account",
    items: [
      {
        to: "/$workspace/settings/profile",
        label: "Profile",
        icon: UserRound,
        keywords: ["name", "avatar", "username", "email", "leave workspace"],
      },
      {
        to: "/$workspace/settings/preferences",
        label: "Preferences",
        icon: Palette,
        keywords: ["theme", "dark mode", "appearance", "font", "density", "full names"],
      },
      {
        to: "/$workspace/settings/notifications",
        label: "Notifications",
        icon: Bell,
        keywords: ["email", "digest", "inbox"],
      },
      {
        to: "/$workspace/settings/account-security",
        label: "Security & access",
        icon: KeyRound,
        keywords: [
          "sessions",
          "passkeys",
          "api keys",
          "tokens",
          "connected accounts",
          "google",
          "password",
        ],
      },
    ],
  },
];

/** Does an item match the settings search? Label or keyword, case-insensitive. */
export function matchesSearch(item: { label: string; keywords: string[] }, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.label, ...item.keywords].some((w) => w.toLowerCase().includes(q));
}
