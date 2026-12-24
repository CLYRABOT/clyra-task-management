/** Public surface of the issues feature: screens, the create dialog and the data seam. */
export { Pill, TeamIcon } from "./components/bits.tsx";
export { CreateIssueDialog } from "./components/create-issue-dialog.tsx";
export {
  AssigneePicker,
  LabelsPicker,
  OptionPicker,
  type PickerOption,
  PriorityPicker,
} from "./components/pickers.tsx";
export {
  PROJECT_COLORS,
  PROJECT_ICONS,
  ProjectIcon,
  ProjectStatusIcon,
} from "./components/project-bits.tsx";
export {
  type IssuesQuery,
  useIssue,
  useIssueByIdentifier,
  useIssueLabels,
  useIssues,
  useLabels,
  useSubIssues,
  useTeamByKey,
  useTeams,
  useUsers,
  useWorkflowStates,
} from "./data/hooks.ts";
export { ensureWorkspaceData, firstTeamKey } from "./data/load.ts";
export {
  createIssue,
  createIssueRelation,
  deleteIssue,
  deleteIssueRelation,
  setIssueLabels,
  updateIssue,
} from "./data/mutations.ts";
export {
  useMilestones,
  useProject,
  useProjectLabels,
  useProjectProgress,
  useProjects,
} from "./data/project-hooks.ts";
export { createProject, createProjectLabel, updateProject } from "./data/project-mutations.ts";
export { disposeEngines, useSyncStatus } from "./data/sync.ts";
export { EmojiPanel } from "./editor/emoji-picker.tsx";
export { LazyRichEditor, type RichEditorHandle } from "./editor/lazy-rich-editor.tsx";
export { clearLocalDocs } from "./editor/local-docs.ts";
export { type IssueLayout, type IssueView, isIssueView } from "./lib/view.ts";
export { IssuePage } from "./pages/issue-page.tsx";
export { MyIssuesPage } from "./pages/my-issues-page.tsx";
export { TeamIssuesPage } from "./pages/team-issues-page.tsx";
export { openCreateIssue } from "./ui-store.ts";
