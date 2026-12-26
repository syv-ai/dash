import { describe, expect, it } from 'vitest';
import { RAIL_PX } from '@renderer/ui/components';
import { listLeastPx, SIDEBAR_GUTTER_PX } from '@renderer/features/inspector';
import { LEFT_SIDEBAR_DEFAULT_PCT, LEFT_SIDEBAR_MIN_PX } from '@renderer/features/sidebar';
import {
  dragged,
  expanded,
  inspectorToggled,
  LEFT_SIDEBAR_MAX_PCT,
  leftToggled,
  MAIN_MIN_PX,
  mostPx,
  narrowed,
  reset,
  type ShellAsked,
  type ShellState,
  shownListPct,
  shownNarrow,
  shownShell,
  situated,
  switched,
} from '../shellModel';

const WIDE = 1278;
const INSPECTOR_MIN = listLeastPx(180, false);
const pctOf = (px: number) => (px / WIDE) * 100;

const shell = (asked: Partial<ShellAsked> = {}, rest: Partial<ShellState> = {}): ShellState => ({
  asked: {
    leftOpen: true,
    leftPct: pctOf(300),
    inspectorOpen: true,
    narrowPct: 26,
    expandedPct: null,
    ...asked,
  },
  groupPx: WIDE,
  leftMinPx: LEFT_SIDEBAR_MIN_PX,
  inspectorMinPx: INSPECTOR_MIN,
  editorPx: WIDE * 0.24 - 8,
  task: true,
  expanded: false,
  editorHasRoom: false,
  ...rest,
});

type Act = (s: ShellState) => ShellState;
const run = (s: ShellState, ...acts: Act[]) => acts.reduce((now, act) => act(now), s);
const windowTo =
  (groupPx: number): Act =>
  (s) =>
    situated(s, { groupPx });
/** The window's edge dragged there a step at a time. */
const dragWindowTo =
  (to: number): Act =>
  (s) => {
    let now = s;
    const step = to < s.groupPx ? -25 : 25;
    while (Math.abs(to - now.groupPx) > 25) now = windowTo(now.groupPx + step)(now);
    return windowTo(to)(now);
  };
const drag =
  (side: 'left' | 'inspector', px: number): Act =>
  (s) =>
    dragged(s, side, px);
const narrow: Act = (s) => narrowed(s);
const toProject: Act = (s) => switched(s, { task: false, expanded: false });
const toNarrowTask: Act = (s) => switched(s, { task: true, expanded: false });
const toExpandedTask: Act = (s) => switched(s, { task: true, expanded: true });
const rails = (s: ShellState) => {
  const { leftRailed, inspectorRailed } = shownShell(s);
  return [leftRailed, inspectorRailed];
};

const LEFT_RAILED = RAIL_PX + MAIN_MIN_PX + INSPECTOR_MIN;
const BOTH_OPEN = Math.max(
  LEFT_SIDEBAR_MIN_PX + MAIN_MIN_PX + INSPECTOR_MIN,
  Math.ceil(LEFT_SIDEBAR_MIN_PX / (LEFT_SIDEBAR_MAX_PCT / 100)),
);

describe('a window narrowed', () => {
  it('puts the app sidebar on its rail first, then the task sidebar, and gives both back widening', () => {
    const at = (px: number) => rails(windowTo(px)(shell()));
    expect(at(BOTH_OPEN)).toEqual([false, false]);
    expect(at(BOTH_OPEN - 1)).toEqual([true, false]);
    expect(at(LEFT_RAILED)).toEqual([true, false]);
    expect(at(LEFT_RAILED - 1)).toEqual([true, true]);
  });

  it('keeps every column at its least or wider, at any width with room for the rails', () => {
    const states = [
      shell(),
      run(shell(), expanded),
      run(shell(), expanded, leftToggled),
      run(shell(), drag('inspector', 640)),
      toProject(shell()),
    ];
    for (const s of states) {
      for (let px = MAIN_MIN_PX + 2 * RAIL_PX; px <= 2000; px += 7) {
        const shown = shownShell(windowTo(px)(s));
        expect(shown.main).toBeGreaterThanOrEqual(MAIN_MIN_PX - 0.001);
        expect(shown.left).toBeGreaterThanOrEqual(shown.leftRailed ? RAIL_PX : LEFT_SIDEBAR_MIN_PX);
        if (shown.inspector !== null && !shown.inspectorRailed) {
          expect(shown.inspector).toBeGreaterThanOrEqual(INSPECTOR_MIN);
        }
        expect(shown.left + shown.main + (shown.inspector ?? 0)).toBeCloseTo(px, 5);
      }
    }
  });

  const cases: [string, Act[]][] = [
    ['as it was', []],
    ['with both sidebars dragged', [drag('left', 340), drag('inspector', 450)]],
    ['with a wide task sidebar', [drag('left', 300), drag('inspector', WIDE - 600)]],
    ['expanded', [expanded]],
    ['expanded and dragged', [expanded, drag('inspector', 600)]],
    ['expanded, the app sidebar opened beside it', [expanded, leftToggled]],
    ['expanded, dragged shut and shown again', [expanded, drag('inspector', 0), inspectorToggled]],
    ['opened, dragged and closed again', [drag('inspector', 450), expanded, narrow]],
    ['on the project page', [toProject]],
  ];
  it.each(cases)('and widened gives back the shell %s', (_, acts) => {
    const before = run(shell(), ...acts);
    for (const to of [1000, 950, LEFT_RAILED + 10, 500]) {
      const after = run(before, dragWindowTo(to), dragWindowTo(WIDE));
      expect(shownShell(after)).toEqual(shownShell(before));
      expect(after.asked).toEqual(before.asked);
    }
  });

  // Whatever the person does that names no width leaves the widths they gave.
  const trips: [string, Act[]][] = [
    ['the task sidebar hidden and shown', [inspectorToggled, inspectorToggled]],
    ['the app sidebar hidden and shown', [leftToggled, leftToggled]],
    ['a file opened and closed', [expanded, narrow]],
    ['the task left and opened again', [toProject, toNarrowTask]],
    ['another, expanded task opened and left', [toExpandedTask, toNarrowTask]],
  ];
  it.each(trips.flatMap(([name, acts]) => [600, 950, 1000].map((px) => [name, px, acts] as const)))(
    '%s at %i px changes no width once it widens',
    (_, px, acts) => {
      const before = run(shell(), drag('inspector', 450));
      const after = run(before, dragWindowTo(px), ...acts, dragWindowTo(WIDE));
      expect(shownShell(after)).toEqual(shownShell(before));
    },
  );

  it.each([600, 900, 950, 1000])(
    'a file opened at %i px is as wide once the window widens as one opened there',
    (px) => {
      const there = run(shell(), dragWindowTo(px), expanded, dragWindowTo(WIDE));
      expect(shownShell(there)).toEqual(shownShell(expanded(shell())));
    },
  );

  it('an expanded task opened from the project page there comes off its rail as it widens', () => {
    const s = run(shell(), toProject, dragWindowTo(500), toExpandedTask);
    expect(rails(s)).toEqual([true, true]);
    expect(rails(windowTo(WIDE)(s))).toEqual([false, false]);
  });

  it('a task opened after another was expanded comes back narrow, at the narrow width', () => {
    const s = run(
      shell(),
      expanded,
      dragWindowTo(500),
      toProject,
      toNarrowTask,
      dragWindowTo(WIDE),
    );
    expect(shownShell(s).inspector).toBeCloseTo(0.26 * WIDE, 5);
  });

  it('gives back nothing the person put on its rail', () => {
    const s = run(shell(), leftToggled, inspectorToggled, dragWindowTo(500), dragWindowTo(WIDE));
    expect(rails(s)).toEqual([true, true]);
  });

  it("with no width kept, the app sidebar is at the wide window's default once it widens", () => {
    const s = run(shell({ leftPct: null, leftOpen: false }), dragWindowTo(1000), leftToggled);
    const wide = windowTo(WIDE)(s);
    expect(wide.asked.leftPct).toBeNull();
    expect(shownShell(wide).left).toBeCloseTo(
      Math.max(LEFT_SIDEBAR_MIN_PX, (LEFT_SIDEBAR_DEFAULT_PCT / 100) * WIDE),
      5,
    );
  });

  it.each([600, 700, 800, BOTH_OPEN - 1])(
    'the app sidebar asked for at %i px, with no room for it, costs the task sidebar nothing and comes as it widens',
    (px) => {
      const there = run(shell(), leftToggled, windowTo(px));
      expect(rails(there)).toEqual([true, false]);
      for (const act of [leftToggled, (s: ShellState) => reset(s, 'left')]) {
        const asked = act(there);
        expect(shownShell(asked)).toEqual(shownShell(there));
        expect(rails(windowTo(BOTH_OPEN)(asked))).toEqual([false, false]);
      }
    },
  );

  it('a file opened there leaves the expanded width the person dragged', () => {
    const wide = run(shell(), leftToggled, expanded, drag('inspector', 690));
    const after = run(wide, narrow, dragWindowTo(700), expanded, dragWindowTo(WIDE));
    expect(after.asked).toEqual(wide.asked);
    expect(shownShell(after).inspector).toBeCloseTo(690, 5);
  });
});

describe('narrow and expanded', () => {
  it("expanding lends the app sidebar's room, the centre keeping its width; narrowing gives it back", () => {
    const before = shell();
    const wide = expanded(before);
    expect(rails(wide)).toEqual([true, false]);
    expect(shownShell(leftToggled(wide)).main).toBeCloseTo(shownShell(wide).main, 5);
    expect(shownShell(narrowed(wide))).toEqual(shownShell(before));
  });

  it('the list is as wide as the narrow column', () => {
    const wide = expanded(shell());
    const split = shownShell(wide).inspector! - SIDEBAR_GUTTER_PX;
    expect((shownListPct(wide) / 100) * split).toBeCloseTo(0.26 * WIDE, 5);
  });

  it('the expanded width is kept, less the room lent, through any number of closes', () => {
    const wide = run(shell(), expanded, drag('inspector', 800));
    expect(shownShell(run(wide, narrow, expanded, narrow, expanded)).inspector).toBeCloseTo(800, 5);
    expect(shownShell(leftToggled(wide)).inspector).toBeCloseTo(800 - (300 - RAIL_PX), 5);
  });

  it('a list the person dragged is the narrow width after', () => {
    const s = narrowed(expanded(shell()), { listPct: 30 });
    expect(shownShell(s).inspector).toBeCloseTo(0.3 * WIDE, 5);
  });

  it('a list dragged before the window narrowed is that share of it after', () => {
    const s = run(shell(), expanded, windowTo(1100), (now) => narrowed(now, { listPct: 30 }));
    expect(shownShell(s).inspector).toBeCloseTo(0.3 * 1100, 5);
  });

  it('a task sidebar on its rail plans the list for the split it opens to', () => {
    const wide = expanded(shell());
    expect(shownListPct(run(wide, inspectorToggled))).toBeCloseTo(shownListPct(wide), 5);
  });

  it('dragged narrower than its list needs, it opens again as dragged, the list at half', () => {
    const s = run(shell(), leftToggled, expanded, drag('inspector', 400));
    expect(shownShell(s).inspector).toBeCloseTo(400, 5);
    const again = run(s, narrow, expanded);
    expect(shownShell(again).inspector).toBeCloseTo(400, 5);
    expect(shownListPct(again)).toBe(50);
  });

  it('closing beside a folded column leaves the sidebar on its rail; showing opens it narrow', () => {
    const s = narrowed(expanded(shell()), { listFolded: true });
    expect(rails(s)).toEqual([false, true]);
    expect(shownShell(inspectorToggled(s))).toEqual(shownShell(shell()));
  });

  it("the rail's click shows it narrow, the app sidebar back", () => {
    const s = run(shell(), expanded, drag('inspector', 0), shownNarrow);
    expect(shownShell(s)).toEqual(shownShell(shell()));
  });

  it('an app sidebar the person toggled while expanded stays as they left it', () => {
    expect(rails(run(shell(), expanded, leftToggled, leftToggled, narrow))[0]).toBe(true);
    expect(rails(run(shell(), expanded, leftToggled, narrow))[0]).toBe(false);
  });

  it('⌘B twice beside an editor gives the editor its width back', () => {
    const s = run(shell(), expanded, leftToggled);
    expect(shownShell(run(s, leftToggled, leftToggled)).inspector).toBeCloseTo(
      shownShell(s).inspector!,
      5,
    );
  });
});

describe('⌘B beside an editor', () => {
  const editors: [string, Act[]][] = [
    ['the default', [expanded]],
    ['a dragged width', [expanded, drag('inspector', 800)]],
  ];
  it.each(
    editors.flatMap(([name, acts]) => [900, 950, 1000].map((px) => [name, px, acts] as const)),
  )('twice, from %s, at %i px gives the shell back once it widens', (_, px, acts) => {
    const before = run(shell(), ...acts);
    const after = run(before, dragWindowTo(px), leftToggled, leftToggled, dragWindowTo(WIDE));
    expect(shownShell(after)).toEqual(shownShell(before));
    expect(after.asked).toEqual({ ...before.asked, leftOpen: false });
  });

  it.each(editors)(
    'closing the app sidebar gives %s its room, also once opened again',
    (_, acts) => {
      const wide = run(shell(), ...acts);
      const closed = run(wide, leftToggled, leftToggled);
      expect(shownShell(closed).inspector).toBeCloseTo(shownShell(wide).inspector!, 5);
      const again = run(closed, narrow, expanded);
      expect(shownShell(again)).toEqual(shownShell(closed));
      expect(shownShell(narrowed(again)).leftRailed).toBe(true);
    },
  );

  it.each(editors)("through a loan leaves the centre's width, from %s", (_, acts) => {
    const wide = run(shell(), ...acts);
    const { main } = shownShell(wide);
    expect(shownShell(leftToggled(wide)).main).toBeCloseTo(main, 5);
    expect(shownShell(run(wide, leftToggled, leftToggled)).main).toBeCloseTo(main, 5);
  });

  it('an app sidebar closed anywhere else leaves its room to the centre', () => {
    const closed = shownShell(run(shell(), leftToggled, expanded)).inspector;
    expect(shownShell(run(shell(), expanded, leftToggled, drag('left', 0))).inspector).toBe(closed);
    const behindRail = run(shell(), expanded, leftToggled, inspectorToggled, leftToggled);
    expect(shownShell(inspectorToggled(behindRail)).inspector).toBe(closed);
  });
});

describe('another task or none', () => {
  it('leaves the app sidebar as it was, lent or not', () => {
    const wide = expanded(shell());
    for (const to of [toProject, toNarrowTask, toExpandedTask]) {
      expect(rails(to(wide))[0]).toBe(true);
      expect(shownShell(to(shell())).left).toBeCloseTo(300, 5);
    }
    expect(shownShell(run(wide, toProject, toExpandedTask))).toEqual(shownShell(wide));
    expect(rails(run(wide, toNarrowTask, expanded, narrow))[0]).toBe(false);
  });

  it('a task whose editor is open shows it, though the task sidebar was hidden', () => {
    const hidden = inspectorToggled(shell());
    for (const from of [hidden, toProject(hidden)]) {
      expect(shownShell(toExpandedTask(from))).toEqual(shownShell(toExpandedTask(shell())));
    }
    expect(rails(toNarrowTask(toProject(hidden)))[1]).toBe(true);
  });

  it('a list folded beside the editor left puts a narrow task on the rail, and no other', () => {
    const wide = expanded(shell());
    const folded = { listFolded: true };
    expect(rails(switched(wide, { task: true, expanded: false }, folded))[1]).toBe(true);
    expect(switched(wide, { task: true, expanded: true }, folded)).toEqual(wide);
    expect(toNarrowTask(switched(wide, { task: false, expanded: false }, folded))).toEqual(
      toNarrowTask(wide),
    );
  });

  it('⌘B just before a switch to an expanded task is kept, and ends the loan', () => {
    const s = run(shell(), expanded, leftToggled, toExpandedTask);
    expect(rails(s)[0]).toBe(false);
    expect(rails(narrowed(s))[0]).toBe(false);
  });

  it('an app sidebar opened on the project page stays open, the editor taking the room it leaves', () => {
    const s = run(shell(), expanded, toProject, leftToggled, toExpandedTask);
    expect(shownShell(s).left).toBeCloseTo(300, 5);
    expect(shownShell(s).inspector).toBeCloseTo(2 * 0.26 * WIDE + 8, 5);
  });

  it('an app sidebar opened where the centre has no room takes it from the task sidebar', () => {
    const s = run(shell(), leftToggled, drag('inspector', WIDE), leftToggled);
    expect(shownShell(s)).toMatchObject({ left: 300, main: MAIN_MIN_PX });
  });
});

describe('a handle', () => {
  it('dragged under halfway to its rail shuts the sidebar, which opens again at its width', () => {
    for (const side of ['left', 'inspector'] as const) {
      const before = shell();
      const least = side === 'left' ? LEFT_SIDEBAR_MIN_PX : INSPECTOR_MIN;
      const shut = dragged(before, side, (RAIL_PX + least) / 2 - 1);
      expect(shownShell(shut)[side]).toBe(RAIL_PX);
      const toggle = side === 'left' ? leftToggled : inspectorToggled;
      expect(shownShell(toggle(shut))).toEqual(shownShell(before));
      expect(shownShell(dragged(before, side, (RAIL_PX + least) / 2 + 1))[side]).toBe(least);
    }
  });

  it('pressed and let go in a window that clamps its sidebar changes nothing', () => {
    const s = windowTo(1000)(shell());
    expect(dragged(s, 'left', shownShell(s).left)).toBe(s);
  });

  it("leaves the other sidebar's asked width alone", () => {
    const s = shell();
    expect(dragged(s, 'inspector', WIDE).asked.leftPct).toBe(s.asked.leftPct);
    expect(dragged(s, 'left', 340).asked.narrowPct).toBe(s.asked.narrowPct);
  });

  it('draws a lent app sidebar out of its rail, ending the loan', () => {
    const s = run(shell(), expanded, drag('left', 280));
    expect(shownShell(s).left).toBeCloseTo(280, 5);
    expect(rails(narrowed(s))[0]).toBe(false);
  });

  it('goes no further than its sidebar can', () => {
    for (const s of [shell(), expanded(shell()), windowTo(1000)(shell())]) {
      for (const side of ['left', 'inspector'] as const) {
        const most = mostPx(s, side);
        expect(shownShell(dragged(s, side, most))[side]).toBeCloseTo(most, 5);
        expect(shownShell(dragged(s, side, most + 50))[side]).toBeCloseTo(most, 5);
      }
    }
  });

  it('double-clicked puts its sidebar at the default', () => {
    const s = run(shell(), drag('left', 340), drag('inspector', 450));
    const both = reset(reset(s, 'left'), 'inspector');
    expect(both.asked).toMatchObject({ leftPct: null, narrowPct: null });
    expect(shownShell(both).inspector).toBeCloseTo(0.26 * WIDE, 5);
  });
});
