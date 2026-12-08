import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrReview, PrReviewThread } from '@shared/pr';
import {
  EditorController,
  type EditorView,
  type LayerContext,
  type PaneSurface,
} from '@renderer/features/editor';
import { FakeDiffEditor, fakeMonaco } from '@renderer/features/editor/__tests__/helpers/fakeEditor';
import { fakePage } from '@renderer/features/editor/__tests__/helpers/fakePage';

/*
 * What review binds to a pane's Monaco widget, on a recording one: the PR's
 * threads under their lines (`threadZones`) and the editor lent to the thread steps (`lendToNav`).
 */

// The PR cache: one review, changed when a test says.
const cache = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { review: null as unknown, subscribed: [] as string[] };
  return {
    state,
    listeners,
    prReviews: {
      id: (t: { projectId: string; cwd: string; number: number }) =>
        `${t.projectId}:${t.cwd}:${t.number}`,
      get: () => ({ data: state.review ?? undefined }),
      subscribe(t: { number: number }, listener: () => void) {
        state.subscribed.push(`#${t.number}`);
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  };
});
vi.mock('../../prStore', () => ({ prReviews: cache.prReviews }));
vi.mock('@renderer/features/comments/browser', () => ({ createCommentsBinding: vi.fn() }));
vi.mock('@renderer/features/editor/browser', () => ({ browserPage: {} }));

import { lendToNav, type GroupLayers } from '../paneBinding';
import { createThreadZones } from '../threadZones';

const PR = { kind: 'pr', number: 12 } as EditorView;
const WORKING = { kind: 'working' } as EditorView;

const thread = (id: string, line: number | null, over: Partial<PrReviewThread> = {}) =>
  ({
    id,
    path: 'a.ts',
    line,
    startLine: null,
    side: 'RIGHT',
    resolved: false,
    ...over,
  }) as PrReviewThread;

const load = (threads: PrReviewThread[]) => {
  cache.state.review = { threads } as PrReview;
  for (const listener of [...cache.listeners]) listener();
};

function mount(over: Partial<PaneSurface> = {}) {
  const widget = new FakeDiffEditor();
  const p = fakePage();
  const zones = createThreadZones(p.page);
  const controller = new EditorController<PaneSurface>([zones.extension]);
  let pane = {
    filePath: 'a.ts',
    view: PR,
    projectId: 'p1',
    cwd: '/wt',
    isFileLoaded: true,
    ...over,
  } as PaneSurface;
  controller.bind(widget.asMonaco, fakeMonaco);
  controller.update(pane);
  // The pane draws the threads: it renders again as they change, while mounted.
  const rendering = zones.threads.subscribe(() => controller.update((pane = { ...pane })));
  return {
    widget,
    zones,
    controller,
    /** Stop rendering with the threads. */
    rendering,
    unmount: () => {
      rendering();
      controller.dispose();
    },
    ...p,
    update: (next: Partial<PaneSurface>) => controller.update((pane = { ...pane, ...next })),
    reserved: () =>
      [...widget.modified.zones.values()].map((z) => [z.afterLineNumber, z.heightInPx]),
  };
}

beforeEach(() => {
  cache.state.review = null;
  cache.state.subscribed = [];
  cache.listeners.clear();
});

describe('a PR’s threads under a pane’s lines', () => {
  it('reserves one zone below each of the file’s threads on the PR’s side', () => {
    const pane = mount();
    expect(pane.reserved()).toEqual([]);
    load([
      thread('t1', 3),
      thread('t2', 9, { resolved: true }),
      thread('other-file', 4, { path: 'b.ts' }),
      thread('base-side', 5, { side: 'LEFT' }),
      thread('outdated', null),
    ]);
    // An open thread's card is guessed taller than a resolved one's folded header.
    expect(pane.reserved()).toEqual([
      [3, 120 + 16],
      [9, 44 + 16],
    ]);
    expect(pane.zones.threads.get().map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('reserves a thread’s room once the render that draws its card is in the page', () => {
    const pane = mount();
    pane.rendering();
    load([thread('t1', 3)]);
    // Published for the pane to draw, no room yet.
    expect(pane.zones.threads.get().map((t) => t.id)).toEqual(['t1']);
    expect(pane.reserved()).toEqual([]);
    pane.update({});
    expect(pane.reserved()).toEqual([[3, 120 + 16]]);
    // A render that draws the same threads changes no zone.
    const changes = pane.widget.modified.zoneChanges;
    pane.update({});
    expect(pane.widget.modified.zoneChanges).toBe(changes);
  });

  it('a thread’s zone follows its card’s measured height, and keeps it across a refetch', () => {
    const pane = mount();
    load([thread('t1', 3)]);
    const card = { style: {} } as unknown as HTMLElement;
    pane.zones.wrapperRef('t1')(card);
    pane.resize(card, 210);
    expect(pane.reserved()).toEqual([[3, 210 + 16]]);
    load([thread('t1', 3), thread('t2', 8)]);
    expect(pane.reserved()).toEqual([
      [3, 210 + 16],
      [8, 120 + 16],
    ]);
  });

  it('moves a card onto its zone from Monaco’s layout callback', () => {
    const pane = mount();
    load([thread('t1', 3)]);
    const card = { style: {} } as unknown as HTMLElement;
    pane.zones.wrapperRef('t1')(card);
    [...pane.widget.modified.zones.values()][0]!.onDomNodeTop?.(72);
    expect(card.style.top).toBe('80px');
  });

  it('holds nothing while the file loads, outside a PR’s view, or without a project', () => {
    const pane = mount({ isFileLoaded: false });
    load([thread('t1', 3)]);
    expect(pane.reserved()).toEqual([]);
    pane.update({ isFileLoaded: true });
    expect(pane.reserved()).toHaveLength(1);
    pane.update({ view: WORKING });
    expect(pane.reserved()).toEqual([]);
    expect(pane.zones.threads.get()).toEqual([]);
    expect(cache.listeners.size).toBe(0);
    expect(mount({ projectId: null }).reserved()).toEqual([]);
  });

  it('follows the review of the PR the view names, one subscription at a time', () => {
    const pane = mount();
    pane.update({ filePath: 'b.ts' });
    expect(cache.state.subscribed).toEqual(['#12']);
    pane.update({ view: { kind: 'pr', number: 13 } as EditorView });
    expect(cache.state.subscribed).toEqual(['#12', '#13']);
    expect(cache.listeners.size).toBe(1);
  });

  it('dispose leaves no listener or zone', () => {
    const pane = mount();
    load([thread('t1', 3)]);
    pane.unmount();
    expect(pane.widget.ledger.live).toBe(0);
    expect(pane.reserved()).toEqual([]);
    expect(cache.listeners.size).toBe(0);
  });
});

describe('lending the editor to the thread steps', () => {
  function keys(first: { groups: GroupLayers; pane: Partial<PaneSurface> }) {
    const widget = new FakeDiffEditor();
    const controller = new EditorController<LayerContext<GroupLayers>>([lendToNav]);
    const ctx = (c: typeof first) => ({ groups: c.groups, pane: c.pane as PaneSurface });
    controller.bind(widget.asMonaco, fakeMonaco);
    controller.update(ctx(first));
    return { controller, update: (next: typeof first) => controller.update(ctx(next)) };
  }
  const nav = () => {
    const release = vi.fn();
    const attach = vi.fn((_group: number) => release);
    return { nav: { attach } as unknown as NonNullable<GroupLayers>, attach, release };
  };

  it('lends the pane’s editor to the groups’ navigation while it shows a file of the PR', () => {
    const { nav: groups, attach, release } = nav();
    const pane = keys({ groups, pane: { group: 0, inWorktree: true } });
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0]![0]).toBe(0);
    // A later render with the same navigation lends nothing again.
    pane.update({ groups: { ...groups }, pane: { group: 0, inWorktree: true } });
    expect(attach).toHaveBeenCalledTimes(1);
    pane.update({ groups: null, pane: { group: 0, inWorktree: true } });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('lends nothing for a file outside the worktree, and takes it back on dispose', () => {
    const outside = nav();
    keys({ groups: outside.nav, pane: { group: 0, inWorktree: false } });
    expect(outside.attach).not.toHaveBeenCalled();
    const inside = nav();
    keys({ groups: inside.nav, pane: { group: 1, inWorktree: true } }).controller.dispose();
    expect(inside.release).toHaveBeenCalledTimes(1);
  });
});
