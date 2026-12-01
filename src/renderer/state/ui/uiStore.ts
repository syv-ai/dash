import { create } from 'zustand';
import type { PrRef, Project, Task } from '@shared/types';
import { parseAdoRemote } from '@shared/urls';
import { useProjects } from '@renderer/state/projects';
import { track } from '@renderer/platform';
import type { TaskFromPr, TaskModalDefaults } from './taskModal';

export interface AdoSetup {
  projectId: string;
  organizationUrl: string;
  project: string;
}

type Updater<T> = T | ((prev: T) => T);

const apply = <T>(v: Updater<T>, prev: T): T =>
  typeof v === 'function' ? (v as (p: T) => T)(prev) : v;

export interface UiState {
  // Modal open-flags + targets
  showTaskModal: boolean;
  taskModalProjectId: string | null;
  /** The PR the new task starts from, and the project's task defaults:
   *  set as the dialog opens, by `openNewTask` alone (app/newTask.ts). */
  taskModalFromPr: TaskFromPr | null;
  taskModalDefaults: TaskModalDefaults | null;
  showAddProjectModal: boolean;
  deleteTaskTarget: Task | null;
  deleteProjectTarget: Project | null;
  /** An archived project's tasks, read as its delete opens: they aren't in tasksByProject. */
  deleteProjectArchivedTasks: Task[];
  projectSettingsTarget: Project | null;
  taskSettingsTarget: Task | null;
  adoSetup: AdoSetup | null;
  showSettings: boolean;
  /** The ⌘K task finder. */
  taskFinderOpen: boolean;
  /** The "restart sessions on the new Claude Code" dialog (toast action, sidebar icon). */
  claudeUpdateOpen: boolean;
  /** A task whose sidebar should show Agent's Memory pane; its sidebar takes it once it shows. */
  memoryRequestTaskId: string | null;
  /** A task to show in review mode for a PR (`dashctl review open`); its
   *  sidebar takes it once it shows. */
  prRequest: { taskId: string; pr: PrRef } | null;
  /** The page Settings shows: "tab", or "tab#section" to land on one section; unset is its first page. */
  settingsPage: string | undefined;
  remoteControlModalPtyId: string | null;
  // The terminal drawer's animate flag (the shell's panels' are the layout store's)
  shellDrawerAnimating: boolean;
  // The update the sidebar banner was closed for. Session-only: a ready
  // update installs on quit, and a newer version brings the banner back.
  dismissedUpdateVersion: string | null;
  /** Review mode's Threads tab: which side of its switch shows.
   *  Session-only, the same for every task. */
  reviewThreadsPane: ReviewThreadsPane;
  /** Review mode's Files lists every file at the PR's head, not only the
   *  changed ones. Session-only, the same for every task. */
  reviewAllFiles: boolean;
  /** Drawers (collapsible sections) open or not, by id (`useSectionOpen`);
   *  one not in it keeps its default. Session-only. */
  sectionsOpen: Readonly<Record<string, boolean>>;
}

/** The Threads tab's switch: every exchange with the author, and the notes
 *  to the agent. */
export type ReviewThreadsPane = 'threads' | 'notes';

export interface UiActions {
  setShowTaskModal: (v: boolean) => void;
  setTaskModalProjectId: (v: string | null) => void;
  setShowAddProjectModal: (v: boolean) => void;
  setDeleteTaskTarget: (v: Task | null) => void;
  setDeleteProjectTarget: (v: Project | null, archivedTasks?: Task[]) => void;
  setProjectSettingsTarget: (v: Updater<Project | null>) => void;
  setTaskSettingsTarget: (v: Updater<Task | null>) => void;
  setAdoSetup: (v: AdoSetup | null) => void;
  setTaskFinderOpen: (v: Updater<boolean>) => void;
  setClaudeUpdateOpen: (v: boolean) => void;
  /** Ask `taskId`'s sidebar for Agent's Memory pane (null: the ask was taken). */
  setMemoryRequestTaskId: (v: string | null) => void;
  setPrRequest: (v: { taskId: string; pr: PrRef } | null) => void;
  /** Opens Settings on `page` (its first page without one); an open Settings turns to it. The one way in. */
  openSettings: (page?: string) => void;
  closeSettings: () => void;
  setSettingsPage: (v: string | undefined) => void;
  setRemoteControlModalPtyId: (v: string | null) => void;
  setShellDrawerAnimating: (v: boolean) => void;
  setDismissedUpdateVersion: (v: string | null) => void;
  setReviewThreadsPane: (v: ReviewThreadsPane) => void;
  setReviewAllFiles: (v: boolean) => void;
  setSectionOpen: (id: string, open: boolean) => void;
  /** Offer to connect Azure DevOps when the project's remote is on it. */
  offerAdoSetup: (projectId: string) => void;
}

export type UiStore = UiState & UiActions;

const initialState: UiState = {
  showTaskModal: false,
  taskModalProjectId: null,
  taskModalFromPr: null,
  taskModalDefaults: null,
  showAddProjectModal: false,
  deleteTaskTarget: null,
  deleteProjectTarget: null,
  deleteProjectArchivedTasks: [],
  projectSettingsTarget: null,
  taskSettingsTarget: null,
  adoSetup: null,
  showSettings: false,
  taskFinderOpen: false,
  claudeUpdateOpen: false,
  memoryRequestTaskId: null,
  prRequest: null,
  settingsPage: undefined,
  remoteControlModalPtyId: null,
  shellDrawerAnimating: false,
  dismissedUpdateVersion: null,
  reviewThreadsPane: 'threads',
  reviewAllFiles: false,
  sectionsOpen: {},
};

export const useUi = create<UiStore>((set) => ({
  ...initialState,

  setShowTaskModal: (v) => set({ showTaskModal: v }),
  setTaskModalProjectId: (v) => set({ taskModalProjectId: v }),
  setShowAddProjectModal: (v) => set({ showAddProjectModal: v }),
  setDeleteTaskTarget: (v) => set({ deleteTaskTarget: v }),
  setDeleteProjectTarget: (v, archivedTasks = []) =>
    set({ deleteProjectTarget: v, deleteProjectArchivedTasks: archivedTasks }),
  setProjectSettingsTarget: (v) =>
    set((s) => ({ projectSettingsTarget: apply(v, s.projectSettingsTarget) })),
  setTaskSettingsTarget: (v) =>
    set((s) => ({ taskSettingsTarget: apply(v, s.taskSettingsTarget) })),
  setAdoSetup: (v) => set({ adoSetup: v }),
  setTaskFinderOpen: (v) =>
    set((s) => {
      const open = apply(v, s.taskFinderOpen);
      if (open && !s.taskFinderOpen) track('task_finder_opened');
      return { taskFinderOpen: open };
    }),
  setClaudeUpdateOpen: (v) => set({ claudeUpdateOpen: v }),
  setMemoryRequestTaskId: (v) => set({ memoryRequestTaskId: v }),
  setPrRequest: (v) => set({ prRequest: v }),
  openSettings: (page) => set({ showSettings: true, settingsPage: page }),
  closeSettings: () => set({ showSettings: false }),
  setSettingsPage: (v) => set({ settingsPage: v }),
  setRemoteControlModalPtyId: (v) => set({ remoteControlModalPtyId: v }),
  setShellDrawerAnimating: (v) => set({ shellDrawerAnimating: v }),
  setDismissedUpdateVersion: (v) => set({ dismissedUpdateVersion: v }),
  setReviewThreadsPane: (v) => set({ reviewThreadsPane: v }),
  setReviewAllFiles: (v) => set({ reviewAllFiles: v }),
  setSectionOpen: (id, open) => set((s) => ({ sectionsOpen: { ...s.sectionsOpen, [id]: open } })),
  offerAdoSetup: (projectId) => {
    const remote = useProjects.getState().projects.find((p) => p.id === projectId)?.gitRemote;
    const ado = remote ? parseAdoRemote(remote) : null;
    if (ado)
      set({ adoSetup: { projectId, organizationUrl: ado.organizationUrl, project: ado.project } });
  },
}));
