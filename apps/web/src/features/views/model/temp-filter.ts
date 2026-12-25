/**
 * Temporary filters on a saved view (V6): conditions added on top of the view's own, kept in
 * the URL (`?f=`) so a filtered view can be shared or reloaded, until an editor saves them.
 */
import {
  EMPTY_VIEW_FILTER,
  type ViewFilterGroup,
  type ViewKind,
  type ViewSetCondition,
  viewFilterSchema,
} from "@clyra/domain";

const toBase64Url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const fromBase64Url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

export function encodeFilter(f: ViewFilterGroup): string | undefined {
  return f.children.length ? toBase64Url(JSON.stringify(f)) : undefined;
}

/** A malformed or foreign `?f=` is ignored, not an error. */
export function decodeFilter(kind: ViewKind, raw: string | undefined): ViewFilterGroup {
  if (!raw) return EMPTY_VIEW_FILTER;
  try {
    const parsed = viewFilterSchema(kind).safeParse(JSON.parse(fromBase64Url(raw)));
    return parsed.success ? (parsed.data as ViewFilterGroup) : EMPTY_VIEW_FILTER;
  } catch {
    return EMPTY_VIEW_FILTER;
  }
}

/** The view's filter AND the temporary one, flattened when the view's is an AND too. */
export function combineFilters(base: ViewFilterGroup, extra: ViewFilterGroup): ViewFilterGroup {
  if (!extra.children.length) return base;
  if (!base.children.length) return extra;
  if (base.combinator === "and")
    return { ...base, children: [...base.children, ...extra.children] };
  return { kind: "group", combinator: "and", children: [base, ...extra.children] };
}

/** Quick filter from the details panel: adds `field is value`, or takes it away again. */
export function toggleQuickFilter(
  temp: ViewFilterGroup,
  field: string,
  value: string,
): ViewFilterGroup {
  const has = temp.children.some(
    (c) => c.kind === "set" && c.field === field && c.op === "is" && c.values.includes(value),
  );
  if (has)
    return {
      ...temp,
      children: temp.children.filter(
        (c) =>
          !(c.kind === "set" && c.field === field && c.op === "is" && c.values.includes(value)),
      ),
    };
  const added: ViewSetCondition = { kind: "set", field, op: "is", values: [value] };
  return { kind: "group", combinator: "and", children: [...temp.children, added] };
}

export const removeCondition = (temp: ViewFilterGroup, index: number): ViewFilterGroup => ({
  ...temp,
  children: temp.children.filter((_, i) => i !== index),
});
