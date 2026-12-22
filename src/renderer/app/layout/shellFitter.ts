import { storage, type StorageKey } from '@renderer/platform';
import type { GroupImperativeHandle, PanelImperativeHandle } from '@renderer/ui/primitives';
import { fitShell, MAIN_MIN_PX, type ShellFit, shellWidths } from './shellFit';

type Side = 'left' | 'inspector';

/** Which sidebars' panels are open, as the library has them. */
type PanelsOpen = Record<Side, boolean>;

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
  /** Where the task sidebar comes back: its mode's remembered width, %. */
  inspectorBackPct(): number;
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
 * only by the room the centre has to spare, never the task sidebar's. A
 * collapse between a resize and its fit is the width's, whoever made it.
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
  let frame = 0;

  const keep = (next: Taken) => {
    if (next.left === taken.left && next.inspector === taken.inspector) return;
    taken = next;
    storage.set(TAKEN, next);
  };

  const panelsOpen = (): PanelsOpen => ({
    left: deps.left()?.isCollapsed() === false,
    inspector: deps.inspector()?.isCollapsed() === false,
  });

  /** `open`: the panels the fit takes as open, whatever the library did to them since. */
  const fit = (open = panelsOpen()) => {
    const left = deps.left();
    const group = deps.group();
    if (!left || !group) return;
    const inspector = deps.inspector();
    // The shell fills the window.
    const groupPx = window.innerWidth;
    const room = { groupPx, ...deps.mins(groupPx) };
    const awaiting = deps.awaitsTask();
    const leftTaken = taken.left && !(awaiting && leftGivenForNow);
    // A sidebar the width took counts as on its rail whatever the library did
    // since: widening, its clamp snaps a rail open at its least.
    const leftOpen = open.left && !leftTaken;
    const inspectorOpen = inspector ? open.inspector && !taken.inspector : null;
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
    const want = shellWidths(next.open, room, {
      left: leftOpen ? Math.min(leftPx, laidOut('sidebar') + spare) : leftPx,
      inspector:
        inspector && inspectorOpen
          ? laidOut('changes')
          : next.open.inspector
            ? (deps.inspectorBackPct() / 100) * groupPx
            : 0,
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
        if (!deps.busy()) fit();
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
    /**
     * The task sidebar's least width is about to change: returns the fit to
     * run once the library has laid the shell out for it. What the library
     * folds for the need is the width's, given back once the need or the
     * window leaves the room. It fits at once, a motion running or not, so no
     * frame shows the fold; a pending resize's own fit sees to it instead.
     */
    beforeNeed(): () => void {
      const open = panelsOpen();
      return () => {
        if (!resized) fit(open);
      };
    },
    /** The app sidebar's panel opened: released, unless a fit opened it for now. */
    leftOpened() {
      if (!leftGivenForNow) release('left');
    },
  };
}
