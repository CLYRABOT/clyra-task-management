import { createFileRoute } from "@tanstack/react-router";
import { AuditLogPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/audit-log")({
  head: () => ({ meta: [{ title: "Audit log · Settings · Clyra" }] }),
  component: AuditLogPage,
});
