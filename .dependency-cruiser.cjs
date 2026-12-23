/** Module boundaries from docs/design/01-system-design.md §13 and ADR-0001. */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "packages-never-import-apps",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "domain-is-pure",
      comment: "packages/domain is shared with the browser: no server-only dependencies.",
      severity: "error",
      from: { path: "^packages/domain/" },
      to: { path: "^packages/(db|config)/|node_modules/(pg|pino|drizzle-orm)/" },
    },
    {
      name: "web-is-client-only",
      comment: "The browser bundle must not pull in server packages.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^packages/(db|config)/|^apps/server/" },
    },
    {
      name: "core-never-imports-ee",
      comment:
        "AGPL core must not depend on enterprise code (ADR-0004). ee registers itself at boot.",
      severity: "error",
      from: { path: "^(apps|packages)/" },
      to: { path: "^ee/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(dist|\\.output|\\.tanstack)/" },
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "default"] },
  },
};
