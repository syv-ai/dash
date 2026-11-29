import type { editor as monacoEditor } from 'monaco-editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCodeEditor, Ledger } from '@renderer/features/editor/__tests__/helpers/fakeEditor';
import { fakePage } from '@renderer/features/editor/__tests__/helpers/fakePage';
import type { LiveComment } from '../../types';
import { anchorGroups, createViewzones, draftKey } from '../viewzones';

const live = (id: string, startLine: number, endLine = startLine) =>
  ({ id, startLine, endLine }) as LiveComment;

const element = () => ({ style: {} }) as unknown as HTMLElement;

function mount() {
  const ledger = new Ledger();
  const editor = new FakeCodeEditor(ledger);
  const p = fakePage();
  const zones = createViewzones(p.page);
  zones.attach(editor as unknown as monacoEditor.ICodeEditor);
  const heights = () => [...editor.zones.values()].map((z) => [z.afterLineNumber, z.heightInPx]);
  return { ledger, editor, zones, heights, ...p };
}

// The tweens' frames: run when the test says, at the time it says.
let frames: Array<(now: number) => void> = [];
const runFrames = (now: number) => {
  const due = frames;
  frames = [];
  for (const frame of due) frame(now);
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = () => {}));
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('anchorGroups', () => {
  it('groups comments on identical lines, in line order; an overlap is its own group', () => {
    const groups = anchorGroups([live('b', 7), live('a', 3, 5), live('c', 3, 5), live('d', 3, 4)]);
    expect(groups.map((g) => [g.key, g.comments.map((c) => c.id)])).toEqual([
      ['3:5', ['a', 'c']],
      ['3:4', ['d']],
      ['7:7', ['b']],
    ]);
  });
});

describe('draftKey', () => {
  it('is the edited group’s key for an edit, and its own for a fresh draft', () => {
    expect(draftKey(null, null)).toBeNull();
    expect(draftKey({ start: 3, end: 5 }, 'c1')).toBe('3:5');
    expect(draftKey({ start: 3, end: 5 }, null)).toBe('draft:3:5');
  });
});

describe('the comment view zones', () => {
  it('a viewzone’s height follows its measured content', () => {
    const z = mount();
    const draft = element();
    z.zones.innerRef('draft:4:4')(draft);
    z.zones.show({ groups: [], pendingRange: { start: 4, end: 4 }, editingId: null });
    // Above its line, at the height guessed for a draft plus the zone's pads.
    expect(z.heights()).toEqual([[3, 130 + 24]]);
    z.resize(draft, 200);
    expect(z.heights()).toEqual([[3, 200 + 24]]);
    z.resize(draft, 90);
    expect(z.heights()).toEqual([[3, 90 + 24]]);
  });

  it('a persisted bubble’s zone opens from nothing to its measured height over the slow motion', () => {
    const z = mount();
    const bubble = element();
    z.zones.innerRef('3:3')(bubble);
    z.resize(bubble, 60);
    z.zones.show({ groups: anchorGroups([live('c1', 3)]), pendingRange: null, editingId: null });
    expect(z.heights()).toEqual([[2, 0]]);
    runFrames(240);
    expect(z.heights()[0]![1]).toBe(42);
    runFrames(480);
    expect(z.heights()).toEqual([[2, 84]]);
    expect(frames).toEqual([]);
  });

  it('a draft submitted hands its zone’s height to the comment on its line: no second entrance', () => {
    const z = mount();
    z.zones.show({ groups: [], pendingRange: { start: 4, end: 4 }, editingId: null });
    z.zones.show({ groups: anchorGroups([live('c1', 4)]), pendingRange: null, editingId: null });
    // The persisted zone starts where the draft's stood, then snaps to its own.
    expect(z.editor.zones.size).toBe(1);
    expect(z.heights()).toEqual([[3, 96 + 24]]);
  });

  it('a render that draws the same bubbles changes no zone', () => {
    const z = mount();
    const wants = { groups: anchorGroups([live('c1', 3)]), pendingRange: null, editingId: null };
    z.zones.show(wants);
    runFrames(480);
    const changes = z.editor.zoneChanges;
    z.zones.show({ ...wants, groups: anchorGroups([live('c1', 3)]) });
    expect(z.editor.zoneChanges).toBe(changes);
    expect(frames).toEqual([]);
  });

  it('folds a group to nothing and opens it again', () => {
    const z = mount();
    z.zones.show({ groups: anchorGroups([live('c1', 3)]), pendingRange: null, editingId: null });
    runFrames(480);
    expect(z.heights()).toEqual([[2, 120]]);
    z.zones.toggle('3:3');
    runFrames(480);
    expect(z.heights()).toEqual([[2, 0]]);
    expect(z.zones.collapsed.get().has('3:3')).toBe(true);
    z.zones.toggle('3:3');
    runFrames(480);
    expect(z.heights()).toEqual([[2, 120]]);
  });

  it('moves a bubble’s wrapper onto its zone from Monaco’s layout callbacks', () => {
    const z = mount();
    const wrapper = element();
    z.zones.wrapperRef('3:3')(wrapper);
    z.zones.show({ groups: anchorGroups([live('c1', 3)]), pendingRange: null, editingId: null });
    const [zone] = [...z.editor.zones.values()];
    zone!.onDomNodeTop?.(54);
    zone!.onComputedHeight?.(120);
    expect(wrapper.style).toMatchObject({ top: '54px', height: '120px' });
  });

  it('hands out the same ref for a key each render', () => {
    const { zones } = mount();
    expect(zones.innerRef('3:3')).toBe(zones.innerRef('3:3'));
    expect(zones.wrapperRef('3:3')).not.toBe(zones.innerRef('3:3'));
  });

  it('says so when the editor scrolls or lays out, for what is drawn from its geometry', () => {
    const z = mount();
    const before = z.zones.layout.get();
    z.editor.fire('scrollChange');
    z.editor.fire('layoutChange');
    expect(z.zones.layout.get()).toBe(before + 2);
  });

  it('detach leaves no zone, listener or frame', () => {
    const z = mount();
    z.zones.show({ groups: anchorGroups([live('c1', 3)]), pendingRange: null, editingId: null });
    expect(frames).toHaveLength(1);
    z.zones.detach();
    expect(z.editor.zones.size).toBe(0);
    expect(z.ledger.live).toBe(0);
    runFrames(100);
    expect(frames).toEqual([]);
  });
});
