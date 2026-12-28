/**
 * The path a request really had. Better Auth gives hooks the route's template ("/callback/:id")
 * and its parameters separately, so matching on `path` alone never sees which provider it was.
 */
export function requestPath(
  ctx: { path?: string | undefined; params?: unknown } | null | undefined,
): string | undefined {
  const params = (ctx?.params ?? {}) as Record<string, unknown>;
  return ctx?.path?.replace(/:(\w+)/g, (template, name: string) => {
    const value = params[name];
    return typeof value === "string" ? value : template;
  });
}
