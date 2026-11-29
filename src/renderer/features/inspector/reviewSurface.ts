import type { ReviewSurface } from '@renderer/features/review';
import type { EditorWorkspace } from '@renderer/features/editor/browser';
import type { EditorView } from '@renderer/features/editor';
import { segmentOnMode, viewForMode, type CodeSegment } from './sidebarState';

const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };

/** The editor's view as review mode's surface moves it: read back at once. */
export type SurfaceWorkspace = Pick<EditorWorkspace, 'currentView' | 'selectView' | 'showPr'>;

/** The sidebar's view as review mode's surface moves it: read back at once. */
export interface SurfaceSidebar {
  /** The view the sidebar shows now, ahead of the render that shows it. */
  currentSegment: () => CodeSegment | 'details';
  /** Show a view (also where Details returns to). */
  showSegment: (next: CodeSegment) => void;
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
        ws.selectView(WORKING);
      }
    },
    showSegment: (on, landOn) => {
      const segment = sidebar.currentSegment();
      const next = landOn ?? segmentOnMode({ segment, was: on === 'exit', now: on === 'enter' });
      if (next !== segment && next !== 'details') sidebar.showSegment(next);
    },
  };
}
