import { storage, type StorageKey } from '@renderer/platform';
import type { GroupImperativeHandle, PanelImperativeHandle } from '@renderer/ui/primitives';
import { fitShell, MAIN_MIN_PX, samePct, type ShellFit, shellWidths } from './shellFit';

type Side = 'left' | 'inspector';

/** What the window's width took, kept across runs: a quit while narrow
 *  relaunches wide with the sidebars given back, not left on their rails as
 *  if the person had put them there. */
interface Taken {
  left: boolean;
  inspector: boolean;
}

const NOTHING_TAKEN: Taken = { left: false, inspector: false };

const TAKEN: StorageKey<Taken> = {
  name: 'dash:shell-taken',
  decode: (raw) => {
    const saved: unknown = raw === null ? null : JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return NOTHING_TAKEN;
    const { left, inspector } = saved as Partial<Taken>;
    return { left: left === true, inspector: inspector === true };
  },
  encode: (value) => JSON.stringify(value),
};

/** The task sidebar's share as asked for, never one a plan cut to a narrow
 *  window's room, and the mode it was for, as each has a width of its own. */
export interface InspectorAsk {
  pct: number;
  expanded: boolean;
}

/** The task sidebar's share (%) in a layout of the shell's group. */
export interface InspectorReport {
  /** As last asked for, which a narrow window clamps without changing. */
  asked: number;
  /** As it shows. */
  shown: number;
  /** Whether Dash asked for the change (a fit's too), not the person. */
  dashAsked: boolean;
  collapsed: boolean;
  expanded: boolean;
}

/** What the fitter reads of the shell. */
export interface ShellFitterDeps {
  group(): GroupImperativeHandle | null;
  left(): PanelImperativeHandle | null;
  inspector(): PanelImperativeHandle | null;
  /** The sidebars' least widths, px, in a shell `groupPx` wide. */
  mins(groupPx: number): { leftMinPx: number; inspectorMinPx: number };
  /** The app sidebar's width while it is open, %: its kept one, which a
   *  narrower window may have clamped, or the one a drag has it at. */
  leftOpenPct(): number;
  /** The share (%) the task sidebar is owed in a shell `groupPx` wide: the
   *  last ask's (null: none that holds) if it was for the mode it is in, or that
   *  mode's own width there. */
  inspectorOwedPct(asked: InspectorAsk | null, groupPx: number): number;
  /** A planned motion or an ease owns the panels. */
  busy(): boolean;
  /** The selected task's list is still to load: the shell shows no task
   *  sidebar yet, and the task's own set of panels, once it mounts, comes
   *  with a layout of its own. */
  awaitsTask(): boolean;
}

/**
 * The shell fitted to the window's width (`fitShell`): its sidebars on their
 * rails where they don't fit, given back as it widens. It fits two frames
 * after a resize: a frame asked for in the resize runs before the panel
 * library's ResizeObserver takes the new width, and a panel moved then is
 * clamped to the old one. The library's own clamp, one greedy pass, can
 * leave a sidebar open under its least width or a rail squeezed; the fit
 * sets one layout where it did, at once (a window being dragged takes no
 * ease), and leaves the library's otherwise, so a widening window gets back
 * the layout it had. The app sidebar's width is its kept one, not what an
 * earlier fit in a narrower window left it at; open already, it widens to it
 * only by the room the centre has to spare, never the task sidebar's. The task
 * sidebar's is the share last asked for by anyone but a fit, in the mode it is
 * in, or else that mode's own: a fit's own is its least in a narrow window,
 * and as a share it would grow with the window.
 * A collapse between a resize and its fit is the width's, whoever made it.
 *
 * While the shell awaits its task, an app sidebar the width took is given back
 * only for now: the note stays, as the task's own set may come with it on its
 * rail, until a fit after the wait settles it or the person shuts the sidebar.
 */
export function createShellFitter(deps: ShellFitterDeps) {
  let taken: Taken = NOTHING_TAKEN;
  // The app sidebar, `taken` still, was given back while the shell awaits its task.
  let leftGivenForNow = false;
  let resized = false;
  // The window changed since the last fit that ran: one a motion put off
  // still owes the task sidebar its asked share.
  let unfitted = false;
  let frame = 0;
  // The task sidebar as last asked for by anyone but a fit.
  let inspectorAsk: InspectorAsk | null = null;
  let lastInspector: InspectorReport | null = null;
  // A fit opened the task sidebar, and its panel is still to say so.
  let inspectorGivenBack = false;

  const keep = (next: Taken) => {
    if (next.left === taken.left && next.inspector === taken.inspector) return;
    taken = next;
    storage.set(TAKEN, next);
  };

  const fit = () => {
    const left = deps.left();
    const group = deps.group();
    if (!left || !group || deps.busy()) return;
    const inspector = deps.inspector();
    const afterResize = unfitted;
    // On the project page there is no task sidebar to fit: the next task's is owed it.
    if (inspector) unfitted = false;
    // The shell fills the window.
    const groupPx = window.innerWidth;
    const room = { groupPx, ...deps.mins(groupPx) };
    const awaiting = deps.awaitsTask();
    const leftTaken = taken.left && !(awaiting && leftGivenForNow);
    // A sidebar the width took counts as on its rail whatever the library did
    // since: widening, its clamp snaps a rail open at its least.
    const leftOpen = !left.isCollapsed() && !leftTaken;
    const inspectorOpen = inspector ? !inspector.isCollapsed() && !taken.inspector : null;
    const next: ShellFit = fitShell(
      {
        open: { left: leftOpen, inspector: inspectorOpen },
        taken: { left: leftTaken, inspector: taken.inspector },
      },
      room,
    );
    leftGivenForNow = awaiting && taken.left && !next.taken.left;
    keep({ ...next.taken, left: next.taken.left || leftGivenForNow });
    const at = group.getLayout();
    const laidOut = (id: string) => ((at[id] ?? 0) / 100) * groupPx;
    const leftPx = (deps.leftOpenPct() / 100) * groupPx;
    const spare = Math.max(0, laidOut('main') - MAIN_MIN_PX);
    if (next.open.inspector && !inspectorOpen) {
      // Off its rail already, the library opened it before this fit and its
      // panel has reported that: no report is still to come.
      inspectorGivenBack = inspector?.isCollapsed() ?? false;
    }
    // With no window change it stays where a move of the person's or Dash's
    // left it: moving it then would be a jump nobody asked for.
    const inspectorAtAsked = afterResize || !inspectorOpen;
    const want = shellWidths(next.open, room, {
      left: leftOpen ? Math.min(leftPx, laidOut('sidebar') + spare) : leftPx,
      inspector:
        inspector && next.open.inspector && inspectorAtAsked
          ? // Worked out anew by each fit, never kept as the ask: a default is in
            // px, and the share it makes of a narrow window is too wide later.
            (deps.inspectorOwedPct(inspectorAsk, groupPx) / 100) * groupPx
          : (inspector?.getSize().inPixels ?? 0),
    });
    const off = (id: string, px: number | null) => px !== null && Math.abs(laidOut(id) - px) > 1;
    if (!off('sidebar', want.left) && !off('main', want.main) && !off('changes', want.inspector)) {
      return;
    }
    const pct = (px: number) => (px / groupPx) * 100;
    group.setLayout({
      sidebar: pct(want.left),
      main: pct(want.main),
      ...(want.inspector !== null && { changes: pct(want.inspector) }),
    });
  };

  /** Fit two frames from now; a later ask replaces an earlier one. */
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        resized = false;
        fit();
      });
    });
  };

  /** A sidebar opened, or the person toggled it: no longer the width's to
   *  give back. One the library opens between a resize and its fit is the
   *  fit's. */
  const release = (side: Side) => {
    if (resized) return;
    keep({ ...taken, [side]: false });
  };

  return {
    schedule,
    /** Read what an earlier run's width took and fit on every resize; returns the teardown. */
    start(): () => void {
      taken = storage.get(TAKEN);
      const onResize = () => {
        resized = true;
        unfitted = true;
        schedule();
      };
      window.addEventListener('resize', onResize);
      return () => {
        window.removeEventListener('resize', onResize);
        cancelAnimationFrame(frame);
      };
    },
    /** A sidebar went to its rail: the width's doing if a resize is pending.
     *  With none, an app sidebar given back for now is shut by the person:
     *  until the task's own set mounts, nothing else shuts it. */
    collapsed(side: Side) {
      if (!resized) {
        if (side === 'left' && leftGivenForNow && deps.awaitsTask()) release('left');
        return;
      }
      if (side === 'left') leftGivenForNow = false;
      keep({ ...taken, [side]: true });
    },
    release,
    /** The task sidebar's panel opened: whether a fit gave it back, at the
     *  share it chose, and it is no show the person or Dash asked for. */
    inspectorOpened(): boolean {
      const byFit = inspectorGivenBack;
      inspectorGivenBack = false;
      return byFit;
    },
    /** Dash asked for the task sidebar (null: at a width that is no ask, which
     *  ends the last one). */
    inspectorAsked(ask: InspectorAsk | null) {
      inspectorAsk = ask;
    },
    /** The group laid the task sidebar out. A drag changes its share both as
     *  asked and as it shows: the window's clamp changes only the second, a
     *  drag of another panel in a clamped window only the first. */
    inspectorLaidOut(next: InspectorReport) {
      const last = lastInspector;
      lastInspector = next;
      if (next.dashAsked || next.collapsed) return;
      // The first is the layout an earlier run saved: of a sidebar the width
      // took, its rail's share, which a wider window opens at its least.
      if (!last && taken.inspector) return;
      if (last && (samePct(next.asked, last.asked) || samePct(next.shown, last.shown))) return;
      inspectorAsk = { pct: next.asked, expanded: next.expanded };
    },
    /** The app sidebar's panel opened: released, unless a fit opened it for now. */
    leftOpened() {
      if (!leftGivenForNow) release('left');
    },
  };
}
