import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/dock';

/* What a task's dock keeps of the person's own: the message being written, while main sends and Claude Code gives back. */

const h = vi.hoisted(() => ({
  request: vi.fn((_channel: string, _arg?: unknown): Promise<unknown> => Promise.resolve()),
  confirm: vi.fn(() => Promise.resolve(true)),
  failure: vi.fn(),
}));
vi.mock('@renderer/platform', () => ({
  request: h.request,
  confirm: h.confirm,
  toast: { failure: h.failure },
}));

const { draftOf, quoteInDraft, sendDraft, setDraft, switchNow, takeDock, useDocks } =
  await import('../dockStore');

const compose = (draft = ''): Dock => ({
  kind: 'compose',
  busy: false,
  mode: null,
  promptComing: false,
  draft,
  pasted: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  useDocks.setState({ docks: {}, drafts: {}, pasted: {}, givenBack: {} });
});

describe('a quote', () => {
  it('goes in the box line by line, with room for the answer', () => {
    quoteInDraft('t1', '\none\n\ntwo\n');
    expect(draftOf('t1')).toBe('> one\n>\n> two\n\n');
  });

  it('goes after what is being written', () => {
    setDraft('t1', 'first this\n');
    quoteInDraft('t1', 'one');
    expect(draftOf('t1')).toBe('first this\n\n> one\n\n');
  });
});

describe('a message an interrupt gave back', () => {
  it('goes on in the box, once', () => {
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it');
    setDraft('t1', '');
    takeDock('t1', { ...compose('fix it'), mode: 'plan mode' } as Dock);
    expect(draftOf('t1')).toBe('');
  });

  it('goes before what is being written, once, though a prompt shows in between', () => {
    setDraft('t1', 'the next one');
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it\nthe next one');
    takeDock('t1', { kind: 'starting' });
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it\nthe next one');
  });

  it('is news again once the box was empty', () => {
    takeDock('t1', compose('fix it'));
    setDraft('t1', '');
    takeDock('t1', compose());
    takeDock('t1', compose('fix it'));
    expect(draftOf('t1')).toBe('fix it');
  });
});

describe('sending', () => {
  it('frees the box at once: what is written meanwhile is the next message', async () => {
    setDraft('t1', 'hello');
    const sent = sendDraft('t1');
    expect(draftOf('t1')).toBe('');
    setDraft('t1', 'and then');
    await sent;
    expect(draftOf('t1')).toBe('and then');
    await sendDraft('t1');
    expect(h.request.mock.calls).toEqual([
      ['conversation:send', { taskId: 't1', text: 'hello', pasted: [] }],
      ['conversation:send', { taskId: 't1', text: 'and then', pasted: [] }],
    ]);
  });

  it('gives a refused message back, before what was written since', async () => {
    h.request.mockRejectedValueOnce(new Error('no'));
    setDraft('t1', 'hello');
    const sent = sendDraft('t1');
    setDraft('t1', 'and then');
    await sent;
    expect(draftOf('t1')).toBe('hello\nand then');
  });

  it('keeps a refused message, says why, and can send it again', async () => {
    const refusal = new Error('Answer what Claude asks first.');
    h.request.mockRejectedValueOnce(refusal);
    setDraft('t1', 'hello');
    await sendDraft('t1');
    expect(draftOf('t1')).toBe('hello');
    expect(h.failure).toHaveBeenCalledWith('The message was not sent', refusal);
    await sendDraft('t1');
    expect(draftOf('t1')).toBe('');
  });

  it('says which of it was pasted, also when a refused one is sent again', async () => {
    h.request.mockRejectedValueOnce(new Error('no'));
    setDraft('t1', 'see: ');
    setDraft('t1', 'see: a log', 'pasted');
    const first = sendDraft('t1');
    setDraft('t1', 'and then');
    await first;
    setDraft('t1', 'so, see: a log\nand then');
    await sendDraft('t1');
    expect(h.request).toHaveBeenLastCalledWith('conversation:send', {
      taskId: 't1',
      text: 'so, see: a log\nand then',
      pasted: [{ start: 9, end: 14 }],
    });
    setDraft('t1', 'mine');
    await sendDraft('t1');
    expect(h.request).toHaveBeenLastCalledWith(
      'conversation:send',
      expect.objectContaining({ pasted: [] }),
    );
  });

  it('sends no blank message', async () => {
    setDraft('t1', ' \n');
    await sendDraft('t1');
    expect(h.request).not.toHaveBeenCalled();
  });
});

describe('restarting to switch now', () => {
  it('asks first, as it cuts the turn off', async () => {
    h.confirm.mockResolvedValueOnce(false);
    await switchNow('t1');
    expect(h.request).not.toHaveBeenCalled();
  });

  it('attaches again after the restart, and not after one that failed', async () => {
    await switchNow('t1');
    expect(h.request.mock.calls.map(([channel]) => channel)).toEqual([
      'pty:restartSession',
      'conversation:reopen',
    ]);
    h.request.mockClear();
    h.request.mockRejectedValueOnce(new Error('no'));
    await switchNow('t1');
    expect(h.request).toHaveBeenCalledTimes(1);
  });
});
