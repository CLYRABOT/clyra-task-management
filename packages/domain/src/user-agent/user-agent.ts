/**
 * Just enough user-agent parsing to label a session ("Chrome on macOS"). Order matters: Edge and
 * Opera include "Chrome", and Chrome includes "Safari".
 */
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\/([\d.]+)/, "Edge"],
  [/OPR\/([\d.]+)/, "Opera"],
  [/Firefox\/([\d.]+)|FxiOS\/([\d.]+)/, "Firefox"],
  [/CriOS\/([\d.]+)|Chrome\/([\d.]+)/, "Chrome"],
  [/Version\/([\d.]+).*Safari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows NT/, "Windows"],
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

export type ParsedUserAgent = { browser: string | null; os: string | null; label: string };

export function parseUserAgent(ua: string | null | undefined): ParsedUserAgent {
  if (!ua) return { browser: null, os: null, label: "Unknown device" };
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? null;
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null;
  const label =
    browser && os
      ? `${browser} on ${os}`
      : (browser ?? os ?? (/clyra/i.test(ua) ? "Clyra app" : "Unknown device"));
  return { browser, os, label };
}
