/**
 * The open task's sidebar views, outside React: the view shown, where the
 * Details toggle returns to, and Agent's pane. Review mode moves the view
 * between renders (its surface reads it back at once), and the sidebar's
 * boot module answers the requests to show a view (`sidebarModule`), so
 * the view is the store's, not a component's state. One task's at a time:
 * each task becoming the open one starts it over (`open`).
 */
import { create } from 'zustand';
import type { AgentPane } from '@renderer/features/agent';
import { modeOf } from '@renderer/features/review';
import { segmentOnMode, type CodeSegment, type SidebarView } from './sidebarState';

interface TaskSidebarState {
  /** The task the views are of; null with no task open. */
  taskId: string | null;
  /** What the list shows: a view, or the task's details. */
  segment: SidebarView;
  /** The view the Details toggle returns to. */
  lastCode: CodeSegment;
  /** Agent's pane: the session's scratchpad or the project's memory. */
  agentPane: AgentPane;
}

/** The view the task sidebar opens on: Overview for a task already in
 *  review mode (as far as the store knows), else Files. */
export function initialSegment(taskId: string): 'overview' | 'files' {
  const mode = modeOf(taskId);
  return segmentOnMode({
    segment: 'files',
    was: undefined,
    now: mode === undefined ? undefined : mode !== null,
  });
}

export const useTaskSidebar = create<TaskSidebarState>(() => ({
  taskId: null,
  segment: 'files',
  lastCode: 'files',
  agentPane: 'scratchpad',
}));

const set = (patch: Partial<TaskSidebarState>) => useTaskSidebar.setState(patch);

export const taskSidebar = {
  /** The task's sidebar starts over: on its first view, Agent on the scratchpad. */
  open(taskId: string | null): void {
    const segment = taskId ? initialSegment(taskId) : 'files';
    set({ taskId, segment, lastCode: segment, agentPane: 'scratchpad' });
  },

  /** The view shown now, whoever has rendered it or not. */
  current(): SidebarView {
    return useTaskSidebar.getState().segment;
  },

  /** Show a view, where Details returns to as well. */
  show(next: CodeSegment): void {
    const { segment, lastCode } = useTaskSidebar.getState();
    if (segment !== next || lastCode !== next) set({ segment: next, lastCode: next });
  },

  /** Show the task's details; leaving them returns to the view before. */
  showDetails(): void {
    set({ segment: 'details' });
  },

  setAgentPane(agentPane: AgentPane): void {
    set({ agentPane });
  },
};
