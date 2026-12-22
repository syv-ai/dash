import type { ReviewSurface } from '@renderer/features/review';
import type { EditorWorkspace } from '@renderer/features/editor/browser';
import { WORKING_VIEW } from '@renderer/features/editor';
import { sidebarViewOnMode, viewForMode } from './sidebarState';
import type { TabView } from './sidebarViews';

/** The editor's view as review mode's surface moves it: read back at once. */
export type SurfaceWorkspace = Pick<EditorWorkspace, 'currentView' | 'selectView' | 'showPr'>;

/** The sidebar's view as review mode's surface moves it: read back at once. */
export interface SurfaceSidebar {
  /** The view the sidebar shows now, ahead of the render that shows it. */
  currentView: () => TabView | 'details';
  /** Show a view (also where Details returns to). */
  showView: (next: TabView) => void;
}

/**
 * Review mode's surface for a task (`ReviewSurface`): the editor and the sidebar follow
 * the mode (`reviewMode`'s machine says when, `sidebarState`'s rules say what), one exit
 * rule however it ends. The workspace and the sidebar say what shows now, ahead of the
 * render: two changes in one tick (an exit, then a jump) must not read the same render.
 */
export function reviewSurface(ws: SurfaceWorkspace, sidebar: SurfaceSidebar): ReviewSurface {
  return {
    showPr: (pr, { at, signal, overCommit }) => {
      if (overCommit || viewForMode({ mode: pr, view: ws.currentView(), review: at }) === 'pr') {
        void ws.showPr(pr, signal);
      }
    },
    showWorking: (ended) => {
      const view = ws.currentView();
      if (viewForMode({ mode: null, ended, view, review: null }) === 'working') {
        ws.selectView(WORKING_VIEW);
      }
    },
    showSidebarView: (on, landOn) => {
      const shown = sidebar.currentView();
      const next =
        landOn ?? sidebarViewOnMode({ view: shown, was: on === 'exit', now: on === 'enter' });
      if (next !== shown && next !== 'details') sidebar.showView(next);
    },
  };
}
