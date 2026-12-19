import type { editor as monacoEditor } from 'monaco-editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCodeEditor, Ledger } from '@renderer/features/editor/__tests__/helpers/fakeEditor';
import { fakePage } from '@renderer/features/editor/__tests__/helpers/fakePage';
import { anchorGroups, createViewzones, draftKey, zoneGroups } from '../viewzones';
import type { FileComment, LineComment } from '@shared/diffComments';

const live = (id: string, startLine: number, endLine = startLine) =>
  ({ id, startLine, endLine }) as LineComment;

const onFile = (id: string, createdAt = '') =>
  ({ id, startLine: null, endLine: null, createdAt }) as FileComment;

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
    expect(groups.map((g) => [g.anchorLine, g.comments.map((c) => c.id)])).toEqual([
      [3, ['a', 'c']],
      [3, ['d']],
      [7, ['b']],
    ]);
  });

  it('keys a group by its oldest comment, not its lines: the same group wherever typing moves it', () => {
    const [before] = anchorGroups([live('b', 3), live('a', 3)]);
    const [after] = anchorGroups([live('b', 9), live('a', 9)]);
    expect(before!.key).toBe('a');
    expect(after!.key).toBe('a');
  });
});

describe('zoneGroups', () => {
  it('puts the comments on the whole file in one group at line 0, ahead of a group on line 1', () => {
    const groups = zoneGroups([onFile('f2', 'b'), onFile('f1', 'a')], [live('l1', 1)]);
    expect(groups.map((g) => [g.key, g.anchorLine, g.comments.map((c) => c.id)])).toEqual([
      ['f1', 0, ['f2', 'f1']],
      ['l1', 1, ['l1']],
    ]);
    expect(zoneGroups([], [live('l1', 1)]).map((g) => g.key)).toEqual(['l1']);
  });
});

describe('draftKey', () => {
  it('is a fresh draft’s own key, and none while the composer is closed', () => {
    expect(draftKey(null)).toBeNull();
    expect(draftKey({ start: 3, end: 5 })).toBe('draft:3:5');
    expect(draftKey('file')).toBe('draft:file');
  });
});

describe('the comment view zones', () => {
  it('a viewzone’s height follows its measured content', () => {
    const z = mount();
    const draft = element();
    z.zones.innerRef('draft:4:4')(draft);
    z.zones.show({
      groups: [],
      pendingRange: { start: 4, end: 4 },
      editingId: null,
      anchored: false,
    });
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
    z.zones.innerRef('c1')(bubble);
    z.resize(bubble, 60);
    z.zones.show({
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    expect(z.heights()).toEqual([[2, 0]]);
    runFrames(240);
    expect(z.heights()[0]![1]).toBe(42);
    runFrames(480);
    expect(z.heights()).toEqual([[2, 84]]);
    expect(frames).toEqual([]);
  });

  it('a draft submitted hands its zone’s height to the comment on its line: no second entrance', () => {
    const z = mount();
    z.zones.show({
      groups: [],
      pendingRange: { start: 4, end: 4 },
      editingId: null,
      anchored: false,
    });
    z.zones.show({
      groups: anchorGroups([live('c1', 4)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    // The persisted zone starts where the draft's stood, then snaps to its own.
    expect(z.editor.zones.size).toBe(1);
    expect(z.heights()).toEqual([[3, 96 + 24]]);
  });

  it('a draft on the whole file sits above line 1 ahead of its bubbles, and hands its zone to the file’s group, not to line 1’s', () => {
    const z = mount();
    const lineOne = anchorGroups([live('l1', 1)]);
    z.zones.show({ groups: lineOne, pendingRange: 'file', editingId: null, anchored: false });
    expect([...z.editor.zones.values()].map((v) => [v.afterLineNumber, v.ordinal])).toEqual([
      [0, undefined],
      [0, 0],
    ]);
    z.zones.show({
      groups: zoneGroups([onFile('f1')], [live('l1', 1)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    const file = [...z.editor.zones.values()].find((v) => v.ordinal === 0)!;
    // In the draft's place: no entrance from nothing, straight to its own height.
    expect(file.heightInPx).toBe(96 + 24);
    expect(z.editor.zones.size).toBe(2);
  });

  it('a render that draws the same bubbles changes no zone', () => {
    const z = mount();
    const wants = {
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    };
    z.zones.show(wants);
    runFrames(480);
    const changes = z.editor.zoneChanges;
    z.zones.show({ ...wants, groups: anchorGroups([live('c1', 3)]) });
    expect(z.editor.zoneChanges).toBe(changes);
    expect(frames).toEqual([]);
  });

  it('a comment typing moved keeps its zone, which follows it to its line: no second entrance', () => {
    const z = mount();
    z.zones.show({
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    runFrames(480);
    z.zones.toggle('c1');
    runFrames(480);
    z.zones.show({
      groups: anchorGroups([live('c1', 5)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    // The same zone, still folded, under the new line; nothing tweens.
    expect(z.editor.zones.size).toBe(1);
    expect(z.heights()).toEqual([[4, 0]]);
    expect(frames).toEqual([]);
  });

  it('folds a group to nothing and opens it again', () => {
    const z = mount();
    z.zones.show({
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    runFrames(480);
    expect(z.heights()).toEqual([[2, 120]]);
    z.zones.toggle('c1');
    runFrames(480);
    expect(z.heights()).toEqual([[2, 0]]);
    expect(z.zones.collapsed.get().has('c1')).toBe(true);
    z.zones.toggle('c1');
    runFrames(480);
    expect(z.heights()).toEqual([[2, 120]]);
  });

  it('moves a bubble’s wrapper onto its zone from Monaco’s layout callbacks', () => {
    const z = mount();
    const wrapper = element();
    z.zones.wrapperRef('c1')(wrapper);
    z.zones.show({
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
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
    z.zones.show({
      groups: anchorGroups([live('c1', 3)]),
      pendingRange: null,
      editingId: null,
      anchored: false,
    });
    expect(frames).toHaveLength(1);
    z.zones.detach();
    expect(z.editor.zones.size).toBe(0);
    expect(z.ledger.live).toBe(0);
    runFrames(100);
    expect(frames).toEqual([]);
  });

  it('an edit of the text puts each zone back under its line (Monaco moved it with the lines above), only for comments anchored to line numbers', () => {
    const z = mount();
    const groups = anchorGroups([live('c1', 3), live('c2', 9)]);
    // The working tree's comments move with the text: their zones with them.
    z.zones.show({ groups, pendingRange: null, editingId: null, anchored: false });
    const before = z.editor.zoneLayouts;
    z.editor.fire('changeModelContent');
    expect(z.editor.zoneLayouts).toBe(before);
    // A PR's draft on the working file stays on its line number: so its zone.
    z.zones.show({ groups, pendingRange: null, editingId: null, anchored: true });
    z.editor.fire('changeModelContent');
    expect(z.editor.zoneLayouts).toBe(before + 2);
    // And none to lay out with no comment at all.
    z.zones.show({ groups: [], pendingRange: null, editingId: null, anchored: true });
    const empty = z.editor.zoneLayouts;
    z.editor.fire('changeModelContent');
    expect(z.editor.zoneLayouts).toBe(empty);
  });
});
