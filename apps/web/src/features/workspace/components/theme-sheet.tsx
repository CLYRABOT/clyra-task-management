import { ACCENTS, APPEARANCES, DENSITIES, FONTS, LAYOUTS, type Preferences } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@clyra/ui/components/sheet";
import { ToggleGroup, ToggleGroupItem } from "@clyra/ui/components/toggle-group";
import { cn } from "@clyra/ui/lib/utils";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import {
  flushPreferences,
  resetPreferences,
  setPreferences,
  usePreferences,
} from "#/shared/lib/theme.ts";

const APPEARANCE: Record<Preferences["appearance"], { label: string; icon: typeof Sun }> = {
  light: { label: "Light", icon: Sun },
  dark: { label: "Dark", icon: Moon },
  system: { label: "System", icon: Monitor },
};

/** Swatches show each accent's own colour, whatever the current one is. */
const ACCENT: Record<Preferences["accent"], { label: string; swatch: string }> = {
  neutral: { label: "Neutral", swatch: "oklch(0.21 0.006 285.9)" },
  blue: { label: "Blue", swatch: "oklch(0.546 0.215 262.9)" },
  violet: { label: "Violet", swatch: "oklch(0.541 0.247 293)" },
  rose: { label: "Rose", swatch: "oklch(0.586 0.222 17.6)" },
  orange: { label: "Orange", swatch: "oklch(0.62 0.2 41.1)" },
  green: { label: "Green", swatch: "oklch(0.55 0.16 150)" },
  teal: { label: "Teal", swatch: "oklch(0.511 0.096 186.4)" },
};

const DENSITY: Record<Preferences["density"], { label: string; hint: string }> = {
  comfortable: { label: "Comfortable", hint: "More room to breathe" },
  compact: { label: "Compact", hint: "More on screen" },
};

const LAYOUT: Record<Preferences["layout"], string> = { modern: "Modern", classic: "Classic" };

const FONT: Record<Preferences["font"], { label: string; family: string }> = {
  inter: { label: "Inter", family: '"Inter Variable", sans-serif' },
  geist: { label: "Geist", family: '"Geist Variable", sans-serif' },
  "geist-mono": { label: "Geist Mono", family: '"Geist Mono Variable", monospace' },
  "jetbrains-mono": { label: "JetBrains Mono", family: '"JetBrains Mono Variable", monospace' },
  "source-serif-4": { label: "Source Serif 4", family: '"Source Serif 4 Variable", serif' },
  literata: { label: "Literata", family: '"Literata Variable", serif' },
};

const CARD =
  "h-auto min-w-0 rounded-lg border bg-background p-0 shadow-xs hover:bg-subtle data-[state=on]:border-primary data-[state=on]:bg-background data-[state=on]:ring-1 data-[state=on]:ring-primary";

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium">{title}</h3>
        {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
      </div>
      {children}
    </section>
  );
}

/** Single-choice group that never ends up empty (clicking the selected item keeps it). */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  children,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  className?: string;
  children: (v: T) => ReactNode;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => {
        if (v) onChange(v as T);
      }}
      className={cn("w-full", className)}
    >
      {options.map((o) => (
        <ToggleGroupItem key={o} value={o} className={CARD}>
          {children(o)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** Mini drawing of the app frame for the layout choice. */
function LayoutPreview({ layout }: { layout: Preferences["layout"] }) {
  const modern = layout === "modern";
  return (
    <span aria-hidden="true" className="flex h-14 w-full overflow-hidden rounded-md bg-sidebar">
      <span className="flex w-1/4 flex-col gap-1 p-1.5">
        <span className="h-1 w-3/4 rounded-full bg-muted-foreground/30" />
        <span className="h-1 w-1/2 rounded-full bg-muted-foreground/20" />
        <span className="h-1 w-2/3 rounded-full bg-muted-foreground/20" />
      </span>
      <span
        className={cn(
          "flex flex-1 flex-col gap-1 bg-background p-1.5",
          modern ? "my-1 mr-1 rounded border shadow-xs" : "border-l",
        )}
      >
        <span className="h-1 w-1/3 rounded-full bg-primary/60" />
        <span className="h-1 w-full rounded-full bg-muted" />
        <span className="h-1 w-5/6 rounded-full bg-muted" />
      </span>
    </span>
  );
}

/** Personal appearance settings. Changes apply immediately and are saved to your account. */
export function ThemeSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const prefs = usePreferences();
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) flushPreferences();
        onOpenChange(next);
      }}
    >
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-sm">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>Themes</SheetTitle>
          <SheetDescription>
            Changes apply straight away and follow you to your other devices.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-5 py-5">
          <Section title="Appearance">
            <Choice
              label="Appearance"
              value={prefs.appearance}
              options={APPEARANCES}
              onChange={(appearance) => setPreferences({ appearance })}
              className="grid grid-cols-3 gap-2"
            >
              {(v) => {
                const { label, icon: Icon } = APPEARANCE[v];
                return (
                  <span className="flex flex-col items-center gap-1.5 py-2.5 text-[12px]">
                    <Icon className="size-4" aria-hidden="true" />
                    {label}
                  </span>
                );
              }}
            </Choice>
          </Section>

          <Section title="Theme colour">
            <ToggleGroup
              type="single"
              aria-label="Theme colour"
              value={prefs.accent}
              onValueChange={(v) => {
                if (v) setPreferences({ accent: v as Preferences["accent"] });
              }}
              className="flex w-full flex-wrap justify-between gap-2"
            >
              {ACCENTS.map((a) => (
                <ToggleGroupItem
                  key={a}
                  value={a}
                  aria-label={ACCENT[a].label}
                  title={ACCENT[a].label}
                  className="size-8 min-w-0 rounded-full p-0 hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:ring-2 data-[state=on]:ring-foreground/60"
                >
                  <span
                    className="flex size-6 items-center justify-center rounded-full text-white ring-1 ring-foreground/15 ring-inset"
                    style={{ backgroundColor: ACCENT[a].swatch }}
                  >
                    {prefs.accent === a && <Check className="size-3.5" aria-hidden="true" />}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Section>

          <Section title="Density">
            <Choice
              label="Density"
              value={prefs.density}
              options={DENSITIES}
              onChange={(density) => setPreferences({ density })}
              className="grid grid-cols-2 gap-2"
            >
              {(v) => (
                <span className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left">
                  <span className="text-[13px]">{DENSITY[v].label}</span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {DENSITY[v].hint}
                  </span>
                </span>
              )}
            </Choice>
          </Section>

          <Section title="Layout style" note="Phones always use Classic">
            <Choice
              label="Layout style"
              value={prefs.layout}
              options={LAYOUTS}
              onChange={(layout) => setPreferences({ layout })}
              className="grid grid-cols-2 gap-2"
            >
              {(v) => (
                <span className="flex w-full flex-col gap-2 p-2 text-[12px]">
                  <LayoutPreview layout={v} />
                  {LAYOUT[v]}
                </span>
              )}
            </Choice>
          </Section>

          <Section title="Font">
            <Choice
              label="Font"
              value={prefs.font}
              options={FONTS}
              onChange={(font) => setPreferences({ font })}
              className="grid grid-cols-2 gap-2"
            >
              {(v) => (
                <span
                  className="flex w-full min-w-0 flex-col items-start gap-1 px-3 py-2.5 text-left"
                  style={{ fontFamily: FONT[v].family }}
                >
                  <span className="text-[18px] leading-none">Aa</span>
                  <span className="w-full truncate text-[12px] font-normal">{FONT[v].label}</span>
                </span>
              )}
            </Choice>
          </Section>
        </div>

        <SheetFooter className="flex-row justify-between border-t px-5 py-3">
          <Button variant="ghost" size="sm" onClick={resetPreferences}>
            Reset to defaults
          </Button>
          <Button
            size="sm"
            onClick={() => {
              flushPreferences();
              onOpenChange(false);
            }}
          >
            Done
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
