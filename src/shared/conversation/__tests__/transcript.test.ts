import { describe, expect, it } from 'vitest';
import {
  toRows,
  type ConversationBlock,
  type ConversationEntry,
  type ConversationRow,
  type TaskState,
} from '../transcript';

const whole = (text: string) => ({ text, cut: 0 });
const you = (text: string): ConversationBlock => ({ kind: 'you', text: whole(text), images: 0 });
const claude = (text: string): ConversationBlock => ({ kind: 'claude', text: whole(text) });
const call = (callId: string): ConversationBlock => ({
  kind: 'tool',
  callId,
  name: 'Bash',
  input: { title: callId, command: null, text: whole(callId) },
});
const result = (callId: string, taskId: string | null = null): ConversationBlock => ({
  kind: 'result',
  callId,
  outcome: 'done',
  output: whole(`${callId} ran`),
  patches: [],
  taskId,
});
const task = (taskId: string, state: TaskState): ConversationBlock => ({
  kind: 'task',
  taskId,
  state,
});
const entry = (
  id: string,
  parent: string | null,
  block?: ConversationBlock,
  message: string | null = null,
): ConversationEntry => ({
  id,
  parent,
  message,
  at: null,
  copiedFrom: null,
  blocks: block ? [block] : [],
});

const says = (row: ConversationRow) =>
  row.kind === 'tool'
    ? `${row.callId}: ${row.result?.output.text ?? 'running'}`
    : row.kind === 'notice'
      ? row.text
      : row.kind === 'copied'
        ? `from ${row.sessionId}`
        : row.text.text;

describe('a background task', () => {
  const launch = [entry('1', null, call('a')), entry('2', '1', result('a', 'task1'))];
  const stands = (...after: ConversationEntry[]) =>
    toRows([...launch, ...after], false).flatMap((row) => (row.kind === 'tool' ? [row.task] : []));

  it('runs from its launch, whatever is said meanwhile, until its end is told', () => {
    expect(stands()).toEqual(['running']);
    const said = entry('3', '2', claude('It runs.'));
    expect(stands(said)).toEqual(['running']);
    expect(stands(said, entry('4', '3', task('task2', 'done')))).toEqual(['running']);
    expect(stands(said, entry('4', '3', task('task1', 'failed')))).toEqual(['failed']);
  });

  it('stands as last told: started again after its end, or ended more than once', () => {
    const done = entry('3', '2', task('task1', 'done'));
    const again = entry('4', '3', task('task1', 'running'));
    expect(stands(done, again)).toEqual(['running']);
    expect(stands(done, again, entry('5', '4', task('task1', 'stopped')))).toEqual(['stopped']);
    expect(stands(done, entry('4', '3', task('task1', 'done')))).toEqual(['done']);
  });

  it('has ended though a rewind took back the word of it', () => {
    expect(stands(entry('3', '2', task('task1', 'done')), entry('4', '2', you('instead')))).toEqual(
      ['done'],
    );
  });

  it('draws nothing of its own, its launch read or not', () => {
    expect(toRows([entry('9', '8', task('task1', 'done'))], true)).toEqual([]);
    expect(toRows([entry('1', null, call('b')), entry('2', '1', result('b'))], false)).toEqual([
      expect.objectContaining({ callId: 'b', task: null }),
    ]);
  });
});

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
    // Said as another call of the same message was let run.
    const noted = { ...entry('3', '2'), blocks: [result('b'), you('mind the name')] };
    expect(over(entry('2', '1', call('b'), 'm1'), noted)).toBe(false);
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

describe('what `/context` says', () => {
  const printed = entry('2', '1', { kind: 'output', of: 'command', text: whole('drawn') });
  const kinds = (...entries: ConversationEntry[]) =>
    toRows([entry('1', null, you('/context')), printed, ...entries], false).map(({ kind }) => kind);

  it('shows once, in place of what the terminal drew', () => {
    const report = entry('3', '2', { kind: 'context', text: whole(''), report: null });
    expect(kinds(report)).toEqual(['you', 'context']);
    expect(kinds(entry('3', '2', claude('Hi.')))).toEqual(['you', 'output', 'claude']);
  });
});

describe('a conversation that began as a copy', () => {
  const copied = [
    entry('1', null, you('Fix it')),
    { ...entry('2', '1', claude('Fixed.')), copiedFrom: 's1' },
  ];
  const said = (...own: ConversationEntry[]) => toRows([...copied, ...own], false).map(says);

  it('says where the copy ends, right before what is said next', () => {
    expect(said()).toEqual(['Fix it', 'Fixed.', 'from s1']);
    const own = [
      entry('3', '2'),
      entry('4', '3', you('Now test it')),
      entry('5', '4', claude('OK')),
    ];
    expect(said(...own)).toEqual(['Fix it', 'Fixed.', 'from s1', 'Now test it', 'OK']);
  });
});
