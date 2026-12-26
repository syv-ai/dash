import { describe, expect, it } from 'vitest';
import {
  toRows,
  type ConversationBlock,
  type ConversationEntry,
  type ConversationRow,
} from '../conversation';

const whole = (text: string) => ({ text, cut: 0 });
const you = (text: string): ConversationBlock => ({ kind: 'you', text: whole(text), images: 0 });
const claude = (text: string): ConversationBlock => ({ kind: 'claude', text: whole(text) });
const call = (callId: string): ConversationBlock => ({
  kind: 'tool',
  callId,
  name: 'Bash',
  input: { title: callId, command: null, text: whole(callId) },
});
const result = (callId: string): ConversationBlock => ({
  kind: 'result',
  callId,
  outcome: 'done',
  output: whole(`${callId} ran`),
  patches: [],
});
const entry = (
  id: string,
  parent: string | null,
  block?: ConversationBlock,
  message: string | null = null,
): ConversationEntry => ({ id, parent, message, at: null, blocks: block ? [block] : [] });

const says = (row: ConversationRow) =>
  row.kind === 'tool'
    ? `${row.callId}: ${row.result?.output.text ?? 'running'}`
    : row.kind === 'notice'
      ? row.text
      : row.text.text;

describe('toRows', () => {
  it('puts a result with its call, and leaves a call without one running', () => {
    const rows = toRows(
      [
        entry('1', null, you('go')),
        entry('2', '1', call('a')),
        entry('3', '2', result('a')),
        entry('4', '3', call('b')),
      ],
      false,
    );
    expect(rows.map(says)).toEqual(['go', 'a: a ran', 'b: running']);
  });

  it('knows a call the conversation went on without is over, and one it waits for is not', () => {
    const over = (...after: ConversationEntry[]) =>
      toRows([entry('1', null, call('a'), 'm1'), ...after], false).map(
        (row) => row.kind === 'tool' && row.isOver,
      )[0];
    expect(over()).toBe(false);
    expect(over(entry('2', '1', call('b'), 'm1'))).toBe(false);
    expect(over(entry('2', '1', you('/status')))).toBe(false);
    expect(over(entry('2', '1', claude('on'), 'm2'))).toBe(true);
    expect(over(entry('2', '1', you('never mind')))).toBe(true);
    expect(over(entry('2', '1', result('a')))).toBe(true);
  });

  it('drops what a rewind took back', () => {
    const rows = toRows(
      [
        entry('1', null, you('first')),
        entry('2', '1', claude('one')),
        entry('3', '2', you('taken back')),
        entry('4', '3', claude('taken back too')),
        entry('5', '2', you('instead')),
      ],
      false,
    );
    expect(rows.map(says)).toEqual(['first', 'one', 'instead']);
  });

  it("keeps every parallel call of one message, though the chain goes on from one call's result", () => {
    const rows = toRows(
      [
        entry('1', null, you('go')),
        entry('2', '1', call('a'), 'm1'),
        entry('3', '2', call('b'), 'm1'),
        entry('4', '2', result('a')),
        entry('5', '3', result('b')),
        entry('6', '4', claude('done')),
      ],
      false,
    );
    expect(rows.map(says)).toEqual(['go', 'a: a ran', 'b: b ran', 'done']);
  });

  it('goes on above a new root', () => {
    const rows = toRows(
      [
        entry('5', null, claude('before')),
        entry('6', null, { kind: 'notice', text: 'Compacted', detail: null }),
        entry('7', '6', you('after')),
      ],
      false,
    );
    expect(rows.map(says)).toEqual(['before', 'Compacted', 'after']);
  });

  it('drops what a rewind took back to before the entries read so far', () => {
    const entries = [
      entry('9', '8', claude('taken back')),
      entry('10', '9', claude('taken back too')),
      entry('11', '3', you('instead')),
    ];
    expect(toRows(entries, true).map(says)).toEqual(['instead']);
  });

  it('follows links through entries that draw nothing', () => {
    const rows = toRows(
      [
        entry('1', null, you('first')),
        entry('2', '1', you('taken back')),
        entry('3', '1'),
        entry('4', '3', you('instead')),
      ],
      false,
    );
    expect(rows.map(says)).toEqual(['first', 'instead']);
  });
});
