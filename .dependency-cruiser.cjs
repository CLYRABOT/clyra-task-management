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
      to: { path: "^packages/(db|config|cache)/|node_modules/(pg|pino|drizzle-orm|ioredis)/" },
    },
    {
      name: "richtext-is-shared",
      comment:
        "Editor schema and converters run in the browser and the worker: no server packages.",
      severity: "error",
      from: { path: "^packages/richtext/" },
      to: { path: "^packages/(?!richtext/)|^apps/|node_modules/(pg|pino|drizzle-orm|ioredis)/" },
    },
    {
      name: "sync-engine-has-no-react",
      comment:
        "The sync engine runs in tests, workers and other shells: React bindings live in sync-react (design 04 §3.2).",
      severity: "error",
      from: { path: "^packages/sync-client/" },
      to: { path: "^react(-dom)?$|node_modules/(\\.pnpm/)?react(-dom)?[@/]" },
    },
    {
      name: "sync-react-reads-row-sources",
      comment:
        "Hooks read the pool through RowSource, so the store under it can change (design 04 §4.2).",
      severity: "error",
      from: { path: "^packages/sync-react/" },
      to: { path: "^@tanstack/db$|node_modules/(\\.pnpm/@tanstack\\+db@|@tanstack/db/)" },
    },
    {
      name: "web-is-client-only",
      comment: "The browser bundle must not pull in server packages.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: {
        path: "^packages/(db|config|cache|email|auth|commands|api|sync|jobs|collab)/|^apps/server/",
      },
    },
    {
      name: "web-shared-is-leaf",
      comment:
        "apps/web/src/shared is used by features; it must not reach back into features or routes.",
      severity: "error",
      from: { path: "^apps/web/src/shared/" },
      to: { path: "^apps/web/src/(features|routes)/" },
    },
    {
      name: "web-features-not-routes",
      comment: "Routes compose features, never the other way round.",
      severity: "error",
      from: { path: "^apps/web/src/features/" },
      to: { path: "^apps/web/src/routes/" },
    },
    {
      name: "web-feature-public-api",
      comment:
        "Outside a feature, import it only through its index.ts. Keeps feature internals private.",
      severity: "error",
      from: { path: "^apps/web/src/(features/([^/]+)/|routes/)" },
      to: {
        path: "^apps/web/src/features/[^/]+/.+",
        pathNot: ["^apps/web/src/features/$2/", "^apps/web/src/features/[^/]+/index\\.ts$"],
      },
    },
    {
      name: "package-module-public-api",
      comment:
        "Inside a package, a module folder reaches another module only through its index.ts " +
        "(types/ and shared/ are open to all). packages/ui keeps the shadcn layout.",
      severity: "error",
      from: { path: "^packages/(?!ui/)([^/]+)/src/([^/]+)/" },
      to: {
        path: "^packages/$1/src/[^/]+/.+",
        pathNot: [
          "^packages/$1/src/$2/",
          "^packages/$1/src/[^/]+/index\\.tsx?$",
          "^packages/$1/src/(types|shared)/",
        ],
      },
    },
    {
      name: "package-shared-is-leaf",
      comment: "A package's shared/ helpers serve its modules; they must not reach into them.",
      severity: "error",
      from: { path: "^packages/([^/]+)/src/shared/" },
      to: { path: "^packages/$1/src/(?!types/|shared/)[^/]+/" },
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
