/** Public surface of the projects feature: the list and project screens and the
 * create dialog. */
export { CreateProjectDialog } from "./components/create-project-dialog.tsx";
// Building blocks shared with the initiatives screens.
export { HealthBadge, HealthIcon, HealthPicker, healthLabel } from "./components/health.tsx";
export { ProjectIconPicker } from "./components/icon-picker.tsx";
export { formatPlanned, PlannedDatePicker } from "./components/planned-date-picker.tsx";
export { InlineText } from "./components/project-overview.tsx";
export {
  LeadPicker as PersonPicker,
  ProjectLabelsPicker,
} from "./components/project-pickers.tsx";
export {
  type StatusUpdate,
  StatusUpdateCard,
  StatusUpdateComposer,
} from "./components/updates.tsx";
export { ProjectPage, type ProjectTab } from "./pages/project-page.tsx";
export { ProjectsPage } from "./pages/projects-page.tsx";
export { openCreateProject } from "./ui-store.ts";
