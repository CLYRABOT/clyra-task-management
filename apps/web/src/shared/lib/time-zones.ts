/** Time zones for pickers, labelled like "GMT+5:00 – Asia/Tashkent" and sorted by offset. */

/** Minutes east of UTC for a zone, right now. */
function offsetMinutes(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"));
  return Math.round((local - at.getTime()) / 60_000);
}

export function zoneLabel(zone: string, at = new Date()): string {
  const m = offsetMinutes(zone, at);
  const sign = m < 0 ? "-" : "+";
  const abs = Math.abs(m);
  return `GMT${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")} – ${zone.replaceAll("_", " ")}`;
}

/** Every zone this browser knows, plus `include` if it's missing, ordered by offset then name. */
export function timeZoneOptions(include?: string): { value: string; label: string }[] {
  const all = Intl.supportedValuesOf?.("timeZone") ?? ["UTC"];
  const zones = include && !all.includes(include) ? [include, ...all] : all;
  const at = new Date();
  return zones
    .map((z) => ({ value: z, label: zoneLabel(z, at), offset: offsetMinutes(z, at) }))
    .sort((a, b) => a.offset - b.offset || a.value.localeCompare(b.value))
    .map(({ value, label }) => ({ value, label }));
}

export const browserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
