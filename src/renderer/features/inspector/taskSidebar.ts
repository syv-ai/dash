/**
 * The open task's sidebar views, outside React: review mode moves the view between
 * renders and `sidebarModule` answers asks to show one, so the view is the store's, not
 * a component's. One task's at a time (`open` starts it over).
 */
import { create } from 'zustand';
import type { AgentPane } from '@renderer/features/agent';
import { modeOf } from '@renderer/features/review';
import { sidebarViewOnMode } from './sidebarState';
import { SEARCH_SCOPES, type SearchScope, type SidebarView, type TabView } from './sidebarViews';

const NO_SEARCH = Object.fromEntries(SEARCH_SCOPES.map((scope) => [scope, ''])) as Readonly<
  Record<SearchScope, string>
>;

interface TaskSidebarState {
  /** The task the views are of; null with no task open. */
  taskId: string | null;
  /** What the list shows: a view, or the task's details. */
  view: SidebarView;
  /** The tab view leaving Details returns to. */
  lastTab: TabView;
  /** The view an ask or a link opened for this visit, tab hidden or not: until
   *  another view shows. Null when none is. */
  visiting: TabView | null;
  /** Agent's pane: the session's scratchpad, the project's memory, or (as Context) its window. */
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
  visiting: null,
  agentPane: 'scratchpad',
  search: NO_SEARCH,
  include: '',
}));

const set = (patch: Partial<TaskSidebarState>) => useTaskSidebar.setState(patch);

export const taskSidebar = {
  /** The task's sidebar starts over: on its first view, Agent on the scratchpad, no search. */
  open(taskId: string | null): void {
    const view = taskId ? initialView(taskId) : 'files';
    set({
      taskId,
      view,
      lastTab: view,
      visiting: null,
      agentPane: 'scratchpad',
      search: NO_SEARCH,
      include: '',
    });
  },

  /** The view shown now, whoever has rendered it or not. */
  current(): SidebarView {
    return useTaskSidebar.getState().view;
  },

  /** Show a view, where Details returns to as well. */
  show(next: TabView): void {
    const { view, lastTab, visiting } = useTaskSidebar.getState();
    if (view === next && lastTab === next) return;
    set({ view: next, lastTab: next, visiting: visiting === next ? next : null });
  },

  /** `show` for what isn't a pick of its tab (a link to a commit, an ask for the
   *  task's memory): a hidden tab shows for this visit, the setting unchanged. */
  visit(next: TabView): void {
    set({ view: next, lastTab: next, visiting: next });
  },

  /** The tab shown needs no visit: hiding it from here on takes it away. */
  endVisit(): void {
    set({ visiting: null });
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
