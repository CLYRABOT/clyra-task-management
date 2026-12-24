/** Project visuals shared by the projects screens and the issue pickers. */
import type { ProjectStatus, SyncedProject } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import {
  Bike,
  Book,
  Bot,
  Box,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  Cloud,
  Code,
  Compass,
  Cpu,
  Database,
  Flag,
  Flame,
  FlaskConical,
  Gem,
  Gift,
  Globe,
  GraduationCap,
  Hammer,
  Heart,
  Key,
  Layers,
  Layout,
  Leaf,
  Lightbulb,
  Lock,
  type LucideIcon,
  Mail,
  Map as MapIcon,
  Megaphone,
  MessageSquare,
  Mountain,
  Package,
  Palette,
  PenTool,
  Puzzle,
  Rocket,
  Server,
  Settings,
  Shield,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Star,
  Target,
  Terminal,
  Trophy,
  Truck,
  Users,
  Wrench,
  Zap,
} from "lucide-react";

/** The icon set a project can pick from; stored as `icon:<name>`. */
export const PROJECT_ICONS: Record<string, LucideIcon> = {
  box: Box,
  rocket: Rocket,
  target: Target,
  flag: Flag,
  zap: Zap,
  star: Star,
  sparkles: Sparkles,
  layers: Layers,
  package: Package,
  puzzle: Puzzle,
  code: Code,
  terminal: Terminal,
  bug: Bug,
  database: Database,
  server: Server,
  cloud: Cloud,
  cpu: Cpu,
  smartphone: Smartphone,
  globe: Globe,
  layout: Layout,
  palette: Palette,
  "pen-tool": PenTool,
  shield: Shield,
  lock: Lock,
  key: Key,
  settings: Settings,
  wrench: Wrench,
  hammer: Hammer,
  "flask-conical": FlaskConical,
  lightbulb: Lightbulb,
  book: Book,
  "graduation-cap": GraduationCap,
  briefcase: Briefcase,
  building: Building2,
  users: Users,
  "message-square": MessageSquare,
  mail: Mail,
  megaphone: Megaphone,
  calendar: Calendar,
  map: MapIcon,
  compass: Compass,
  mountain: Mountain,
  leaf: Leaf,
  flame: Flame,
  heart: Heart,
  gem: Gem,
  gift: Gift,
  trophy: Trophy,
  "shopping-cart": ShoppingCart,
  truck: Truck,
  bike: Bike,
  bot: Bot,
};

/** Project colors: data, like team colors, so they're plain hex values. */
export const PROJECT_COLORS = [
  "#6B7280",
  "#5E6AD2",
  "#3B82F6",
  "#06B6D4",
  "#10B981",
  "#22C55E",
  "#EAB308",
  "#F97316",
  "#EF4444",
  "#EC4899",
  "#A855F7",
  "#8B5CF6",
] as const;

/** A project's icon: an emoji, or one of PROJECT_ICONS in the project's color. */
export function ProjectIcon({
  project,
  className,
}: {
  project: Pick<SyncedProject, "icon" | "color">;
  className?: string;
}) {
  const icon = project.icon;
  if (icon && !icon.startsWith("icon:"))
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex size-4 shrink-0 items-center justify-center text-[13px] leading-none",
          className,
        )}
      >
        {icon}
      </span>
    );
  const Icon = (icon && PROJECT_ICONS[icon.slice(5)]) || Box;
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      style={{ color: project.color ?? "var(--muted-foreground)" }}
    />
  );
}

const STATUS_COLORS: Record<ProjectStatus, string> = {
  backlog: "#a1a1aa",
  planned: "#a1a1aa",
  started: "#f59e0b",
  paused: "#a1a1aa",
  completed: "#5E6AD2",
  canceled: "#a1a1aa",
};

/** Project status glyph; In Progress fills with the project's progress (0–1). */
export function ProjectStatusIcon({
  status,
  progress = 0.5,
  className,
}: {
  status: ProjectStatus;
  progress?: number;
  className?: string;
}) {
  const color = STATUS_COLORS[status];
  const common = cn("size-3.5 shrink-0", className);
  switch (status) {
    case "backlog":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeDasharray="2 2.1"
          />
        </svg>
      );
    case "planned":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
        </svg>
      );
    case "started": {
      // A pie slice: at least a sliver so it reads as started, never a full circle.
      const p = Math.min(Math.max(progress, 0.1), 0.9);
      const angle = p * 2 * Math.PI;
      const x = 7 + 3.5 * Math.sin(angle);
      const y = 7 - 3.5 * Math.cos(angle);
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
          <path d={`M7 7V3.5A3.5 3.5 0 ${p > 0.5 ? 1 : 0} 1 ${x} ${y}Z`} fill={color} />
        </svg>
      );
    }
    case "paused":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
          <path d="M5.6 5v4M8.4 5v4" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "completed":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill={color} />
          <path
            d="M4.4 7.2l1.8 1.8 3.5-3.6"
            fill="none"
            stroke="white"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "canceled":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill={color} />
          <path d="M5 5l4 4M9 5l-4 4" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}
