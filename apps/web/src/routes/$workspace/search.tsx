import { createFileRoute } from "@tanstack/react-router";
import { SearchPage } from "#/features/search/index.ts";

export const Route = createFileRoute("/$workspace/search")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s.q === "string" || typeof s.q === "number" ? { q: String(s.q) } : {},
  head: () => ({ meta: [{ title: "Search · Clyra" }] }),
  component: function SearchRoute() {
    return <SearchPage initialQuery={Route.useSearch().q ?? ""} />;
  },
});
