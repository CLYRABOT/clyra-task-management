/** The create-project dialog's state (local UI, not synced). */
import { Store, useSelector } from "@tanstack/react-store";

type ProjectsUi = {
  create: {
    open: boolean;
    /** Team the dialog starts with (the team page it was opened from). */
    teamId: string | null;
    /** Bumped on every open so the form remounts fresh. */
    session: number;
  };
  /** The project page's details column (⌘/Ctrl I). */
  detailsOpen: boolean;
};

const projectsUi = new Store<ProjectsUi>({
  create: { open: false, teamId: null, session: 0 },
  detailsOpen: true,
});

export function useProjectsUi<T>(select: (s: ProjectsUi) => T): T {
  return useSelector(projectsUi, select);
}

export function openCreateProject(teamId: string | null = null) {
  projectsUi.setState((s) => ({
    ...s,
    create: { open: true, teamId, session: s.create.session + 1 },
  }));
}

export function closeCreateProject() {
  projectsUi.setState((s) => ({ ...s, create: { ...s.create, open: false } }));
}

export function toggleProjectDetails() {
  projectsUi.setState((s) => ({ ...s, detailsOpen: !s.detailsOpen }));
}
