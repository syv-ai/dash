import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';

/*
 * The expanded sidebar's list column width as a render sees it, the layout
 * store's planned share stood in for by `planned`, which the column's "the
 * planned width is over" releases as the store does. React's hooks run on a
 * stand-in that keeps each hook's slot across renders and renders again while
 * a render sets state, as React does: no DOM in this suite.
 */

const hooks = vi.hoisted(() => {
  type Instance = { slots: unknown[]; at: number; dirty: boolean };
  let current: Instance | null = null;
  const slot = <T>(init: () => T): [Instance, number, boolean] => {
    const instance = current!;
    const at = instance.at++;
    const fresh = !(at in instance.slots);
    if (fresh) instance.slots[at] = init();
    return [instance, at, fresh];
  };
  const memo = <T>(make: () => T, deps: unknown[]): T => {
    const [instance, at, fresh] = slot(() => ({ value: make(), deps }));
    const kept = instance.slots[at] as { value: T; deps: unknown[] };
    if (!fresh && deps.some((d, i) => !Object.is(d, kept.deps[i]))) {
      instance.slots[at] = { value: make(), deps };
    }
    return (instance.slots[at] as { value: T }).value;
  };
  return {
    /** A component instance running `hook`: `render` runs it as React would. */
    mount<P, R>(hook: (props: P) => R) {
      const instance: Instance = { slots: [], at: 0, dirty: false };
      return {
        render(props: P): R {
          let result: R;
          let passes = 0;
          do {
            instance.at = 0;
            instance.dirty = false;
            current = instance;
            result = hook(props);
            current = null;
          } while (instance.dirty && ++passes < 10);
          return result;
        },
      };
    },
    useState<T>(init: T) {
      const [instance, at] = slot(() => init);
      const set = (next: T) => {
        if (Object.is(instance.slots[at], next)) return;
        instance.slots[at] = next;
        instance.dirty = true;
      };
      return [instance.slots[at] as T, set] as const;
    },
    useRef<T>(init: T) {
      const [instance, at] = slot(() => ({ current: init }));
      return instance.slots[at] as { current: T };
    },
    useMemo: memo,
    useCallback: <T>(fn: T, deps: unknown[]) => memo(() => fn, deps),
  };
});

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useMemo: hooks.useMemo,
  useCallback: hooks.useCallback,
}));

const { useListColumnWidth } = await import('../useListColumnWidth');

type Mode = 'normal' | 'review';

let storage: Map<string, string>;
const stored = () => JSON.parse(storage.get('dash:inspector-widths')!);
/** What waits on the window, by event. */
let waiting: Map<string, (() => void)[]>;
/** The window hears `type`. */
const hear = (type: string) => {
  for (const run of waiting.get(type) ?? []) run();
};
/** The layout store's planned share, as `ActiveTaskInspector` reads it. */
let planned: number | undefined;
const release = () => {
  planned = undefined;
};

/** The list column's panel: the widths it was resized to. */
function listPanel(collapsed = false) {
  const resizes: string[] = [];
  const handle = {
    isCollapsed: () => collapsed,
    resize: (size: string) => void resizes.push(size),
    getSize: () => ({ asPercentage: parseFloat(resizes.at(-1) ?? '0'), inPixels: 0 }),
  } as unknown as PanelImperativeHandle;
  return { resizes, ref: { current: handle } };
}

/** A task's sidebar split beside its editor: the column mounts, and its frame runs. */
async function splitColumn(mode: Mode = 'normal', collapsed = false) {
  const panel = listPanel(collapsed);
  const column = hooks.mount(useListColumnWidth);
  const props = () => ({
    split: true,
    plannedPct: planned,
    mode,
    panelRef: panel.ref,
    onPlannedWidthOver: release,
  });
  let rendered = column.render(props());
  rendered.columnRef({} as HTMLDivElement);
  await vi.advanceTimersByTimeAsync(20);
  return {
    panel,
    /** The mode changes: React hands the element over again only to a
     *  callback that changed. */
    async enter(next: Mode) {
      mode = next;
      const before = rendered.columnRef;
      rendered = column.render(props());
      if (rendered.columnRef !== before) {
        before(null);
        rendered.columnRef({} as HTMLDivElement);
      }
      await vi.advanceTimersByTimeAsync(20);
    },
    rerender: () => (rendered = column.render(props())),
    width: () => rendered.width,
    rendered: () => rendered,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  waiting = new Map();
  storage = new Map([['dash:inspector-widths', JSON.stringify({ list: 40, reviewList: 55 })]]);
  vi.stubGlobal('window', {
    addEventListener: (type: string, run: () => void) => {
      waiting.set(type, [...(waiting.get(type) ?? []), run]);
    },
    removeEventListener: () => {},
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  planned = undefined;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a planned list share', () => {
  it('sizes the column as it splits, and the split keeps it once taken', async () => {
    planned = 22;
    const column = await splitColumn();
    expect(column.panel.resizes).toEqual(['22%']);
    expect(planned).toBeUndefined();
    column.rerender();
    expect(column.width()).toBe(22);
  });

  it("is over once taken: review mode then gives the column review mode's own width", async () => {
    planned = 22;
    const column = await splitColumn();
    column.rerender();
    await column.enter('review');
    expect(column.panel.resizes.at(-1)).toBe('55%');
  });

  it("is over once taken: the next task's column splits at the stored width", async () => {
    planned = 22;
    await splitColumn();
    const next = await splitColumn();
    expect(next.panel.resizes).toEqual(['40%']);
  });
});

describe('a column on its rail', () => {
  it("opens at the planned share it split at, else the mode's own", async () => {
    planned = 22;
    const column = await splitColumn('normal', true);
    expect(column.panel.resizes).toEqual([]);
    expect(column.rendered().openPct()).toBe(22);
    column.rerender();
    await column.enter('review');
    expect(column.rendered().openPct()).toBe(55);
  });

  it("a reset it has no room to take claims no later change as the person's", async () => {
    const column = await splitColumn('normal', true);
    column.rendered().reset();
    // Opened since, by the split.
    column.panel.ref.current.isCollapsed = () => false;
    column.panel.ref.current.resize('50%');
    column.rendered().onLayoutChanged({ main: 50, list: 50 });
    expect(stored().list).toBe(30);
  });

  it('opens at the width it folded from, in the mode it folded in only', async () => {
    const column = await splitColumn('normal');
    column.rendered().onFold(42);
    expect(column.rendered().openPct()).toBe(42);
    await column.enter('review');
    expect(column.rendered().openPct()).toBe(55);
    column.rendered().onFold(48);
    await column.enter('normal');
    expect(column.rendered().openPct()).toBe(40);
  });
});

describe('the divider', () => {
  it("a reset is kept as the mode's default where the split gives the column more", async () => {
    const column = await splitColumn('review');
    const panel = column.panel.ref.current;
    // Too tight for the default: the panel takes its least, and says so.
    panel.resize = () => {
      column.panel.resizes.push('60%');
      column.rendered().onLayoutChanged({ main: 40, list: 60 });
    };
    column.rendered().reset();
    expect(stored().reviewList).toBe(45);
  });

  it.each(['pointerup', 'pointercancel'])(
    'is pressed until %s, past the first change under it',
    async (ended) => {
      const column = await splitColumn();
      column.rendered().press();
      column.rendered().onLayoutChanged({ main: 60, list: 40 });
      expect(column.rendered().pressed()).toBe(true);
      hear(ended);
      expect(column.rendered().pressed()).toBe(false);
    },
  );

  it("a cancelled press claims no later change as the person's", async () => {
    const column = await splitColumn();
    column.rendered().press();
    hear('pointercancel');
    vi.advanceTimersByTime(1000);
    column.panel.ref.current.resize('50%');
    column.rendered().onLayoutChanged({ main: 50, list: 50 });
    expect(stored().list).toBe(40);
  });
});
