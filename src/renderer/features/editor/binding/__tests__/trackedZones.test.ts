import type { editor as monacoEditor } from 'monaco-editor';
import { describe, expect, it, vi } from 'vitest';
import { FakeCodeEditor, Ledger } from '../../__tests__/helpers/fakeEditor';
import { fakePage } from '../../__tests__/helpers/fakePage';
import { createTrackedZones } from '../trackedZones';

const element = () => ({ style: {} }) as unknown as HTMLElement;

function mount() {
  const editor = new FakeCodeEditor(new Ledger());
  const page = fakePage();
  const zones = createTrackedZones(page.page);
  const place = vi.fn();
  zones.attach(editor as unknown as monacoEditor.ICodeEditor, place);
  const held = () => [...editor.zones.values()].map((z) => [z.afterLineNumber, z.heightInPx]);
  return { editor, page, zones, place, held };
}

const zone = (key: string, afterLineNumber: number, height = 100) => ({
  key,
  afterLineNumber,
  height,
});

describe('tracked zones', () => {
  it('holds exactly the zones asked for, moving one whose line changed', () => {
    const z = mount();
    z.zones.set([zone('a', 3), zone('b', 8, 40)]);
    expect(z.held()).toEqual([
      [3, 100],
      [8, 40],
    ]);
    z.zones.set([zone('b', 9, 40)]);
    expect(z.held()).toEqual([[9, 40]]);
    expect(z.zones.has('a')).toBe(false);
  });

  it('the same zones again change nothing on the widget', () => {
    const z = mount();
    z.zones.set([zone('a', 3)]);
    const changes = z.editor.zoneChanges;
    // Another height for a zone already held is `resize`'s.
    z.zones.set([zone('a', 3, 250)]);
    expect(z.editor.zoneChanges).toBe(changes);
    expect(z.held()).toEqual([[3, 100]]);
    z.zones.resize('a', 100);
    expect(z.editor.zoneChanges).toBe(changes);
    z.zones.resize('a', 250);
    expect(z.held()).toEqual([[3, 250]]);
  });

  it('tells where Monaco put a zone, and that it moved', () => {
    const z = mount();
    z.zones.set([zone('a', 3)]);
    const [held] = [...z.editor.zones.values()];
    held!.onDomNodeTop?.(54);
    held!.onComputedHeight?.(100);
    expect(z.zones.box('a')).toEqual({ top: 54, height: 100 });
    expect(z.place.mock.calls).toEqual([['a'], ['a']]);
  });

  it('hands a removed zone’s box to the one that takes its line in the same pass', () => {
    const z = mount();
    z.zones.set([zone('draft', 3, 150)]);
    [...z.editor.zones.values()][0]!.onDomNodeTop?.(54);
    const tookOver = z.zones.set([zone('saved', 3, 90), zone('other', 7)], (target, replaced) =>
      replaced ? replaced.height! : target.height,
    );
    expect(tookOver).toEqual(['saved']);
    // Placed where the draft stood, before Monaco lays it out.
    expect(z.zones.box('saved')).toEqual({ top: 54, height: 150 });
    expect(z.held()).toEqual([
      [3, 150],
      [7, 100],
    ]);
  });

  it('orders zones after one line by ordinal, and hands a box only to a zone of the same ordinal', () => {
    const z = mount();
    z.zones.set([{ ...zone('fileDraft', 0, 150), ordinal: 0 }]);
    [...z.editor.zones.values()][0]!.onDomNodeTop?.(0);
    const tookOver = z.zones.set([zone('line1', 0), { ...zone('file', 0, 90), ordinal: 0 }]);
    expect(tookOver).toEqual(['file']);
    expect([...z.editor.zones.values()].map((v) => v.ordinal)).toEqual([undefined, 0]);
  });

  it('makes a zone again when its ordinal changes, as Monaco reads one only as it adds it', () => {
    const z = mount();
    z.zones.set([{ ...zone('a', 0), ordinal: 0 }]);
    z.zones.set([zone('a', 4)]);
    expect([...z.editor.zones.values()].map((v) => [v.afterLineNumber, v.ordinal])).toEqual([
      [4, undefined],
    ]);
    expect(z.zones.has('a')).toBe(true);
  });

  it('hands out one ref per part and key, holds its element and measures it on request', () => {
    const z = mount();
    const onHeight = vi.fn();
    const ref = z.zones.ref('card', 'a', onHeight);
    expect(z.zones.ref('card', 'a', onHeight)).toBe(ref);
    expect(z.zones.ref('tail', 'a')).not.toBe(ref);
    const card = element();
    ref(card);
    expect(z.zones.element('card', 'a')).toBe(card);
    expect(z.place).toHaveBeenCalledWith('a');
    z.page.resize(card, 80);
    z.page.resize(card, 80);
    expect(onHeight).toHaveBeenCalledExactlyOnceWith(80);
    expect(z.zones.measured('card', 'a')).toBe(80);
    ref(null);
    expect(z.zones.element('card', 'a')).toBeUndefined();
    expect(z.page.observers.size).toBe(0);
  });

  it('forgets the refs and measures of a key no longer held, once it left the page', () => {
    const z = mount();
    const ref = z.zones.ref('card', 'a', () => {});
    const card = element();
    ref(card);
    z.page.resize(card, 80);
    z.zones.set([zone('a', 3)]);
    // Not held, still in the page: its measure stays.
    z.zones.set([]);
    expect(z.zones.measured('card', 'a')).toBe(80);
    ref(null);
    z.zones.set([]);
    expect(z.zones.measured('card', 'a')).toBeUndefined();
    expect(z.zones.ref('card', 'a', () => {})).not.toBe(ref);
  });

  it('detach takes every zone off the widget', () => {
    const z = mount();
    z.zones.set([zone('a', 3), zone('b', 8)]);
    z.zones.detach();
    expect(z.held()).toEqual([]);
    z.zones.set([zone('a', 3)]);
    expect(z.held()).toEqual([]);
  });
});
