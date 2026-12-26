import { create } from 'zustand';
import type { PrRef } from '@shared/pr';
import type { Project, Task } from '@shared/types';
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

/** What the ⌘K palette finds: tasks, commands (after `>`), or the active task's files. */
export type PaletteMode = 'tasks' | 'commands' | 'files';

const apply = <T>(v: Updater<T>, prev: T): T =>
  typeof v === 'function' ? (v as (p: T) => T)(prev) : v;

export interface UiState {
  // Modal open-flags + targets
  showTaskModal: boolean;
  taskModalProjectId: string | null;
  /** The PR the new task starts from, the main task it goes under, and the project's task defaults:
   *  set as the dialog opens, by `openNewTask` alone (features/tasks/newTask.ts). */
  taskModalFromPr: TaskFromPr | null;
  taskModalMainTaskId: string | null;
  taskModalDefaults: TaskModalDefaults | null;
  showAddProjectModal: boolean;
  deleteTaskTarget: Task | null;
  moveTaskTarget: Task | null;
  deleteProjectTarget: Project | null;
  projectSettingsTarget: Project | null;
  taskSettingsTarget: Task | null;
  adoSetup: AdoSetup | null;
  showSettings: boolean;
  /** The ⌘K palette's mode while it is open. */
  palette: PaletteMode | null;
  /** A task whose sidebar should show Agent's Memory pane; its sidebar takes it once it shows. */
  memoryRequestTaskId: string | null;
  /** A project whose page should show its memories; the page takes it once it shows. */
  memoryRequestProjectId: string | null;
  /** A task to show in review mode for a PR (`dashctl review open`); its
   *  sidebar takes it once it shows. */
  prRequest: { taskId: string; pr: PrRef } | null;
  /** The page Settings shows: "tab", or "tab#section" to land on one section; unset is its first page. */
  settingsPage: string | undefined;
  remoteControlModalPtyId: string | null;
  /** Drawers (collapsible sections) open or not, by id (`useSectionOpen`);
   *  one not in it keeps its default. Session-only. */
  sectionsOpen: Readonly<Record<string, boolean>>;
}

export interface UiActions {
  setShowTaskModal: (v: boolean) => void;
  setShowAddProjectModal: (v: boolean) => void;
  setDeleteTaskTarget: (v: Task | null) => void;
  setMoveTaskTarget: (v: Task | null) => void;
  setDeleteProjectTarget: (v: Project | null) => void;
  setProjectSettingsTarget: (v: Updater<Project | null>) => void;
  setTaskSettingsTarget: (v: Updater<Task | null>) => void;
  setAdoSetup: (v: AdoSetup | null) => void;
  /** Opens the palette in `mode`, or turns an open one to it. */
  openPalette: (mode: PaletteMode) => void;
  closePalette: () => void;
  /** Ask `taskId`'s sidebar for Agent's Memory pane (null: the ask was taken). */
  setMemoryRequestTaskId: (v: string | null) => void;
  /** Ask `projectId`'s page for its memories (null: the ask was taken). */
  setMemoryRequestProjectId: (v: string | null) => void;
  setPrRequest: (v: { taskId: string; pr: PrRef } | null) => void;
  /** Opens Settings on `page` (its first page without one); an open Settings turns to it. The one way in. */
  openSettings: (page?: string) => void;
  closeSettings: () => void;
  setSettingsPage: (v: string | undefined) => void;
  setRemoteControlModalPtyId: (v: string | null) => void;
  setSectionOpen: (id: string, open: boolean) => void;
  /** Offer to connect Azure DevOps when the project's remote is on it. */
  offerAdoSetup: (projectId: string) => void;
}

export type UiStore = UiState & UiActions;

const initialState: UiState = {
  showTaskModal: false,
  taskModalProjectId: null,
  taskModalFromPr: null,
  taskModalMainTaskId: null,
  taskModalDefaults: null,
  showAddProjectModal: false,
  deleteTaskTarget: null,
  moveTaskTarget: null,
  deleteProjectTarget: null,
  projectSettingsTarget: null,
  taskSettingsTarget: null,
  adoSetup: null,
  showSettings: false,
  palette: null,
  memoryRequestTaskId: null,
  memoryRequestProjectId: null,
  prRequest: null,
  settingsPage: undefined,
  remoteControlModalPtyId: null,
  sectionsOpen: {},
};

export const useUi = create<UiStore>((set) => ({
  ...initialState,

  setShowTaskModal: (v) => set({ showTaskModal: v }),
  setShowAddProjectModal: (v) => set({ showAddProjectModal: v }),
  setDeleteTaskTarget: (v) => set({ deleteTaskTarget: v }),
  setMoveTaskTarget: (v) => set({ moveTaskTarget: v }),
  setDeleteProjectTarget: (v) => set({ deleteProjectTarget: v }),
  setProjectSettingsTarget: (v) =>
    set((s) => ({ projectSettingsTarget: apply(v, s.projectSettingsTarget) })),
  setTaskSettingsTarget: (v) =>
    set((s) => ({ taskSettingsTarget: apply(v, s.taskSettingsTarget) })),
  setAdoSetup: (v) => set({ adoSetup: v }),
  openPalette: (mode) =>
    set((s) => {
      if (mode === 'tasks' && s.palette === null) track('task_finder_opened');
      return { palette: mode };
    }),
  closePalette: () => set({ palette: null }),
  setMemoryRequestTaskId: (v) => set({ memoryRequestTaskId: v }),
  setMemoryRequestProjectId: (v) => set({ memoryRequestProjectId: v }),
  setPrRequest: (v) => set({ prRequest: v }),
  openSettings: (page) => set({ showSettings: true, settingsPage: page }),
  closeSettings: () => set({ showSettings: false }),
  setSettingsPage: (v) => set({ settingsPage: v }),
  setRemoteControlModalPtyId: (v) => set({ remoteControlModalPtyId: v }),
  setSectionOpen: (id, open) => set((s) => ({ sectionsOpen: { ...s.sectionsOpen, [id]: open } })),
  offerAdoSetup: (projectId) => {
    const remote = useProjects.getState().projects.find((p) => p.id === projectId)?.gitRemote;
    const ado = remote ? parseAdoRemote(remote) : null;
    if (ado)
      set({ adoSetup: { projectId, organizationUrl: ado.organizationUrl, project: ado.project } });
  },
}));
