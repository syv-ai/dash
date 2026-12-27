import { describe, expect, it } from 'vitest';
import { callTitle, textArgumentsSoFar } from '../callTitle';
import { NOTHING_LIVE, takeUpdate, wholeOf, type LiveBlockUpdate } from '../live';

const block = (id: number, from: number, text: string, row: string | null = null) =>
  ({ id, kind: 'text', name: null, callId: null, row, from, text }) satisfies LiveBlockUpdate;
const texts = (live: ReturnType<typeof takeUpdate>) => live?.blocks.map(({ text }) => text);

describe('takeUpdate', () => {
  it('adds each piece where it goes, and drops a block that is no longer sent', () => {
    const one = takeUpdate(NOTHING_LIVE, { blocks: [block(1, 0, 'Hel')], agents: [] })!;
    const two = takeUpdate(one, { blocks: [block(1, 3, 'lo'), block(2, 0, 'And')], agents: [] })!;
    expect(texts(two)).toEqual(['Hello', 'And']);
    // Sent twice, as after an answer that was lost.
    expect(
      texts(takeUpdate(two, { blocks: [block(1, 3, 'lo'), block(2, 3, '')], agents: [] })),
    ).toEqual(['Hello', 'And']);
    expect(texts(takeUpdate(two, { blocks: [block(2, 3, '')], agents: [] }))).toEqual(['And']);
  });

  it('refuses an update that follows one it never had, and takes the whole after it', () => {
    expect(takeUpdate(NOTHING_LIVE, { blocks: [block(1, 3, 'lo')], agents: [] })).toBeNull();
    const held = takeUpdate(NOTHING_LIVE, { blocks: [block(1, 0, 'Hello')], agents: [] })!;
    expect(takeUpdate(NOTHING_LIVE, wholeOf(held))).toEqual(held);
  });

  it('keeps an unchanged block as it is, so only what changed is drawn again', () => {
    const held = takeUpdate(NOTHING_LIVE, {
      blocks: [block(1, 0, 'a', 'r1'), block(2, 0, 'b')],
      agents: [],
    })!;
    const next = takeUpdate(held, {
      blocks: [block(1, 1, '', 'r1'), block(2, 1, '', 'r2')],
      agents: [],
    });
    expect(next!.blocks[0]).toBe(held.blocks[0]);
    expect(next!.blocks[1]).toEqual({ ...held.blocks[1], row: 'r2' });
  });
});

describe('a call named by the start of its arguments', () => {
  const call = JSON.stringify({
    replace_all: false,
    file_path: '/tmp/a "b"\\c.ts',
    old_string: 'one\ntwo',
  });

  it('has the name as soon as it is there, and never fails on where the text is cut', () => {
    const titles = Array.from({ length: call.length + 1 }, (_, n) =>
      callTitle(textArgumentsSoFar(call.slice(0, n))),
    );
    expect(titles[0]).toBe('');
    expect(titles.at(-1)).toBe('/tmp/a "b"\\c.ts');
    expect(titles[call.indexOf('/a')]).toBe('/tmp');
  });

  it('reads up to the first list', () => {
    expect(textArgumentsSoFar('{"a":"x","n":12,"b":"y","todos":[{"c":"z"}],"d":"w"}')).toEqual([
      ['a', 'x'],
      ['b', 'y'],
    ]);
  });
});
