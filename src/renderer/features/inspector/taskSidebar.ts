/**
 * The open task's sidebar views, outside React: review mode moves the view between
 * renders and `sidebarModule` answers asks to show one, so the view is the store's, not
 * a component's. One task's at a time (`open` starts it over).
 */
import { create } from 'zustand';
import type { AgentPane } from '@renderer/features/agent';
import { modeOf } from '@renderer/features/review';
import { sidebarViewOnMode, type TabView, type SidebarView } from './sidebarState';

/** The views with a search box, each keeping its own query. */
export type SearchScope = 'files' | 'history' | 'scratchpad' | 'memory' | 'issues' | 'prs';

const NO_SEARCH: Readonly<Record<SearchScope, string>> = {
  files: '',
  history: '',
  scratchpad: '',
  memory: '',
  issues: '',
  prs: '',
};

interface TaskSidebarState {
  /** The task the views are of; null with no task open. */
  taskId: string | null;
  /** What the list shows: a view, or the task's details. */
  view: SidebarView;
  /** The tab view leaving Details returns to. */
  lastTab: TabView;
  /** Agent's pane: the session's scratchpad or the project's memory. */
  agentPane: AgentPane;
  /** Each view's search query: kept as the view changes, cleared with the task. */
  search: Readonly<Record<SearchScope, string>>;
  /** Files' "Files to include": globs its search keeps to, kept and cleared as `search` is. */
  include: string;
}

/** The view the task sidebar opens on: Overview for a task already in
 *  review mode (as far as the store knows), else Files. */
export function initialView(taskId: string): 'overview' | 'files' {
  const mode = modeOf(taskId);
  return sidebarViewOnMode({
    view: 'files',
    was: undefined,
    now: mode === undefined ? undefined : mode !== null,
  });
}

export const useTaskSidebar = create<TaskSidebarState>(() => ({
  taskId: null,
  view: 'files',
  lastTab: 'files',
  agentPane: 'scratchpad',
  search: NO_SEARCH,
  include: '',
}));

const set = (patch: Partial<TaskSidebarState>) => useTaskSidebar.setState(patch);

export const taskSidebar = {
  /** The task's sidebar starts over: on its first view, Agent on the scratchpad, no search. */
  open(taskId: string | null): void {
    const view = taskId ? initialView(taskId) : 'files';
    set({ taskId, view, lastTab: view, agentPane: 'scratchpad', search: NO_SEARCH, include: '' });
  },

  /** The view shown now, whoever has rendered it or not. */
  current(): SidebarView {
    return useTaskSidebar.getState().view;
  },

  /** Show a view, where Details returns to as well. */
  show(next: TabView): void {
    const { view, lastTab } = useTaskSidebar.getState();
    if (view !== next || lastTab !== next) set({ view: next, lastTab: next });
  },

  /** Show the task's details; leaving them returns to the view before. */
  showDetails(): void {
    set({ view: 'details' });
  },

  setAgentPane(agentPane: AgentPane): void {
    set({ agentPane });
  },

  setSearch(scope: SearchScope, text: string): void {
    const { search } = useTaskSidebar.getState();
    if (search[scope] !== text) set({ search: { ...search, [scope]: text } });
  },

  setInclude(include: string): void {
    if (useTaskSidebar.getState().include !== include) set({ include });
  },
};
