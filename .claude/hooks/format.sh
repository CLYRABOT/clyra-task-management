#!/usr/bin/env bash
# PostToolUse hook: format + safe-fix the file Claude just edited with Biome.
# Never blocks the edit; problems surface later through `pnpm lint`.
set -u
file=$(jq -r '.tool_input.file_path // empty')
[ -z "$file" ] && exit 0
case "$file" in
  *.ts | *.tsx | *.js | *.mjs | *.cjs | *.json | *.css) ;;
  *) exit 0 ;;
esac
case "$file" in
  */routeTree.gen.ts | */drizzle/meta/* | */node_modules/*) exit 0 ;;
esac
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -f "$file" ] && pnpm exec biome check --write --no-errors-on-unmatched "$file" >/dev/null 2>&1
exit 0
