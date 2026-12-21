import { storage, type StorageKey } from '@renderer/platform';
import type { GroupImperativeHandle, PanelImperativeHandle } from '@renderer/ui/primitives';
import { fitShell, type ShellFit, shellWidths } from './shellFit';

type Side = 'left' | 'inspector';

/** What the window's width took, kept across runs: a quit while narrow
 *  relaunches wide with the sidebars given back, not left on their rails as
 *  if the person had put them there. `leftOpenPx`: where the app sidebar comes back. */
interface Taken {
  left: boolean;
  inspector: boolean;
  leftOpenPx: number;
}

const NOTHING_TAKEN: Taken = { left: false, inspector: false, leftOpenPx: 0 };

const TAKEN: StorageKey<Taken> = {
  name: 'dash:shell-taken',
  decode: (raw) => {
    const saved: unknown = raw === null ? null : JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return NOTHING_TAKEN;
    const { left, inspector, leftOpenPx } = saved as Partial<Taken>;
    return {
      left: left === true,
      inspector: inspector === true,
      leftOpenPx: typeof leftOpenPx === 'number' && leftOpenPx > 0 ? leftOpenPx : 0,
    };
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
  /** Where the task sidebar comes back: its mode's remembered width, %. */
  inspectorBackPct(): number;
  /** A planned motion or an ease owns the panels. */
  busy(): boolean;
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
 * the layout it had. A collapse between a resize and its fit is the width's,
 * whoever made it. An expand between the task sidebar's mount and its fit is
 * the library's: it lays a set of panels out from its cache of that set,
 * where its clamp can snap open a rail the width took.
 */
export function createShellFitter(deps: ShellFitterDeps) {
  let taken: Taken = NOTHING_TAKEN;
  let resized = false;
  let inspectorMounted = false;
  let frame = 0;

  const keep = (next: Taken) => {
    if (
      next.left === taken.left &&
      next.inspector === taken.inspector &&
      next.leftOpenPx === taken.leftOpenPx
    ) {
      return;
    }
    taken = next;
    storage.set(TAKEN, next);
  };

  const fit = () => {
    const left = deps.left();
    const group = deps.group();
    if (!left || !group || deps.busy()) return;
    const inspector = deps.inspector();
    // The shell fills the window.
    const groupPx = window.innerWidth;
    const room = { groupPx, ...deps.mins(groupPx) };
    // A sidebar the width took counts as on its rail whatever the library did
    // since: widening, its clamp snaps a rail open at its least.
    const leftOpen = !left.isCollapsed() && !taken.left;
    const inspectorOpen = inspector ? !inspector.isCollapsed() && !taken.inspector : null;
    const leftPx = left.getSize().inPixels;
    const leftOpenPx = leftOpen && leftPx >= room.leftMinPx ? leftPx : taken.leftOpenPx;
    const next: ShellFit = fitShell(
      { open: { left: leftOpen, inspector: inspectorOpen }, taken },
      room,
    );
    keep({ ...next.taken, leftOpenPx });
    const want = shellWidths(next.open, room, {
      left: leftOpen ? leftPx : leftOpenPx,
      inspector:
        inspector && inspectorOpen
          ? inspector.getSize().inPixels
          : next.open.inspector
            ? (deps.inspectorBackPct() / 100) * groupPx
            : 0,
    });
    const at = group.getLayout();
    const off = (id: string, px: number | null) =>
      px !== null && Math.abs(((at[id] ?? 0) / 100) * groupPx - px) > 1;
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
        inspectorMounted = false;
        fit();
      });
    });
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
    /** The task sidebar's panel mounted: fit, what the width took still its own. */
    inspectorMounted() {
      inspectorMounted = true;
      schedule();
    },
    /** A sidebar went to its rail: the width's doing if a resize is pending. */
    collapsed(side: Side) {
      if (resized) keep({ ...taken, [side]: true });
    },
    /** A sidebar opened, or the person toggled it: no longer the width's to
     *  give back. One the library opens between a resize (or the task
     *  sidebar's mount) and its fit is the fit's. */
    release(side: Side) {
      if (resized || (side === 'inspector' && inspectorMounted)) return;
      keep({ ...taken, [side]: false });
    },
  };
}
