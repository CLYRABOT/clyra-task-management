import { Check } from "lucide-react";
import * as React from "react";
import { cn } from "../lib/utils.ts";
import { Popover, PopoverContent, PopoverTrigger } from "./popover.tsx";

/** Swatches shown first; the rainbow button opens a free picker. */
export const COLOR_SWATCHES = [
  "#95a2b3",
  "#eb5757",
  "#f2994a",
  "#f2c94c",
  "#4cb782",
  "#26b5ce",
  "#0b7cf0",
  "#5e6ad2",
  "#e86fae",
] as const;

type Hsv = { h: number; s: number; v: number };

const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));

export function hexToHsv(hex: string): Hsv {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? Number.parseInt(m[1] ?? "0", 16) : 0;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const x = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Drag inside an element and get the pointer position as 0–1 fractions. */
function useDrag(onMove: (x: number, y: number) => void) {
  const ref = React.useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    onMove(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height));
  };
  return {
    ref,
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      move(e);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
    },
  };
}

const RAINBOW = "conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)";

function CustomPicker({
  value,
  onChange,
  onBack,
}: {
  value: string;
  onChange: (hex: string) => void;
  onBack: () => void;
}) {
  const [hsv, setHsv] = React.useState(() => hexToHsv(value));
  const [text, setText] = React.useState(value.replace("#", ""));
  const set = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex.slice(1));
    onChange(hex);
  };
  const area = useDrag((x, y) => set({ ...hsv, s: x, v: 1 - y }));
  const hue = useDrag((_x, y) => set({ ...hsv, h: y * 360 }));
  const nudge = (e: React.KeyboardEvent, key: "s" | "v" | "h") => {
    const step = key === "h" ? 5 : 0.02;
    const delta =
      e.key === "ArrowRight" || e.key === "ArrowUp"
        ? step
        : e.key === "ArrowLeft" || e.key === "ArrowDown"
          ? -step
          : 0;
    if (!delta) return;
    e.preventDefault();
    set({ ...hsv, [key]: key === "h" ? (hsv.h + delta + 360) % 360 : clamp(hsv[key] + delta) });
  };
  return (
    <div className="flex w-[21rem] flex-col gap-3">
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="size-6 shrink-0 rounded-full ring-1 ring-foreground/15 ring-inset"
          style={{ backgroundColor: hsvToHex(hsv) }}
        />
        <label className="flex items-center gap-2 text-[13px]">
          <span className="text-muted-foreground">HEX</span>
          <input
            aria-label="Hex colour"
            value={`#${text}`}
            maxLength={7}
            className="h-7 w-24 rounded-md bg-transparent px-1 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onChange={(e) => {
              const t = e.target.value.replace(/[^0-9a-f]/gi, "").slice(0, 6);
              setText(t);
              if (t.length === 6) {
                const next = hexToHsv(t);
                setHsv(next);
                onChange(`#${t.toLowerCase()}`);
              }
            }}
          />
        </label>
        <button
          type="button"
          aria-label="Back to swatches"
          onClick={onBack}
          className="ml-auto size-7 rounded-full outline-none ring-2 ring-foreground/20 ring-offset-2 ring-offset-popover focus-visible:ring-ring"
          style={{ background: RAINBOW }}
        />
      </div>
      <div className="flex gap-3">
        <div
          {...area}
          role="slider"
          tabIndex={0}
          aria-label="Saturation and brightness"
          aria-valuetext={`saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
          aria-valuenow={Math.round(hsv.s * 100)}
          onKeyDown={(e) => nudge(e, e.key === "ArrowUp" || e.key === "ArrowDown" ? "v" : "s")}
          className="relative h-32 flex-1 cursor-crosshair touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          style={{
            background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`,
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
          />
        </div>
        <div
          {...hue}
          role="slider"
          tabIndex={0}
          aria-label="Hue"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          onKeyDown={(e) => nudge(e, "h")}
          className="relative h-32 w-2 cursor-ns-resize touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          style={{
            background: "linear-gradient(to bottom, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 h-1.5 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-white bg-transparent shadow"
            style={{ top: `${(hsv.h / 360) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * A colour dot that opens swatches, plus a rainbow button for any colour (hex field,
 * saturation/brightness area and hue slider). A swatch applies at once; a custom colour is
 * previewed while you drag and applied when the picker closes, so it's saved once.
 */
export function ColorPicker({
  value,
  onChange,
  label = "Change colour",
  swatches = COLOR_SWATCHES,
  className,
}: {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  swatches?: readonly string[];
  className?: string;
}) {
  const [custom, setCustom] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? value;
  const current = value.toLowerCase();
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) return;
        setCustom(false);
        if (draft && draft !== current) onChange(draft);
        setDraft(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent",
            className,
          )}
        >
          <span
            aria-hidden="true"
            className="size-2.5 rounded-full"
            style={{ backgroundColor: shown }}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn("w-auto rounded-2xl p-2", custom && "w-72 p-3")}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {custom ? (
          <CustomPicker value={shown} onChange={setDraft} onBack={() => setCustom(false)} />
        ) : (
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
            {swatches.map((c) => {
              const on = c.toLowerCase() === current;
              return (
                // biome-ignore lint/a11y/useSemanticElements: a swatch button acts as a radio
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={c}
                  onClick={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                  className="flex size-7 items-center justify-center rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ backgroundColor: c }}
                >
                  {on && (
                    <span className="flex size-3 items-center justify-center rounded-full bg-white">
                      <Check className="sr-only" aria-hidden="true" />
                    </span>
                  )}
                </button>
              );
            })}
            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
            <button
              type="button"
              aria-label="Custom colour"
              onClick={() => setCustom(true)}
              className="size-7 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                background: RAINBOW,
              }}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
