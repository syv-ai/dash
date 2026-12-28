import { beforeEach, describe, expect, it, vi } from 'vitest';
import { statesSeen } from './helpers/statesSeen';

/* The message being written, while the person sends it, goes back through others, and has one given back. */

const h = vi.hoisted(() => ({
  request: vi.fn((_channel: string, _arg?: unknown): Promise<unknown> => Promise.resolve()),
  failure: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock('@renderer/state/ui', () => ({
  useUi: { getState: () => ({ openSettings: h.openSettings }) },
}));
vi.mock('@renderer/platform', () => ({
  request: h.request,
  toast: { failure: h.failure },
  track: vi.fn(),
}));

const {
  attachFiles,
  draftFromPage,
  draftIn,
  draftOf,
  quoteInDraft,
  recall,
  sendDraft,
  setDraft,
  useDrafts,
} = await import('../draftStore');

beforeEach(() => {
  vi.clearAllMocks();
  useDrafts.setState({}, true);
});

it("a command Dash has a page for opens that, not Claude Code's screen", async () => {
  setDraft('t1', '/usage ');
  await sendDraft('t1');
  expect(h.openSettings).toHaveBeenCalledExactlyOnceWith('usage');
  expect(draftOf('t1')).toBe('');
  expect(h.request).not.toHaveBeenCalled();

  setDraft('t1', '/usage-credits');
  await sendDraft('t1');
  expect(h.request).toHaveBeenCalledOnce();
});

it("a page's next draft takes the place of its last, never of what the person wrote", () => {
  setDraft('t1', 'mine');
  expect(draftFromPage('t1', 'page', '4 %')).toBe(true);
  expect(draftFromPage('t1', 'page', '5 %')).toBe(false);
  expect(draftOf('t1')).toBe('mine\n5 %');
  expect(draftFromPage('t1', 'other page', '6 %')).toBe(true);
  setDraft('t1', `${draftOf('t1')}, or so`);
  expect(draftFromPage('t1', 'other page', '7 %')).toBe(true);
  expect(draftOf('t1')).toBe('mine\n5 %\n6 %, or so\n7 %');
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

  it('takes the message, its files and the way back through others in one step, and gives back in one', async () => {
    h.request.mockImplementation(async (channel) => {
      if (channel === 'app:pickFiles') return ['/w/a.txt'];
      if (channel === 'conversation:history') return [{ text: 'before', pasted: [] }];
      throw new Error('no');
    });
    await recall('t1', 1);
    await attachFiles('t1', '/w');
    const drafts = await statesSeen(useDrafts, () => sendDraft('t1'));
    expect(
      drafts.map((all) => {
        const { message, files, recall: recalled } = draftIn(all, 't1');
        return [message.text, files.length, !!recalled];
      }),
    ).toEqual([
      ['', 0, false],
      ['before', 1, false],
    ]);
  });

  it('sends no blank message', async () => {
    setDraft('t1', ' \n');
    await sendDraft('t1');
    expect(h.request).not.toHaveBeenCalled();
  });
});

describe('going back through what was sent', () => {
  const log = { text: 'see a log', pasted: [{ start: 4, end: 9 }] };
  beforeEach(() => {
    h.request.mockImplementation(async (channel) =>
      channel === 'conversation:history' ? [log, { text: 'older', pasted: [] }] : undefined,
    );
  });
  /** Each step, by whether it went anywhere, and what the box then holds. */
  const go = async (...steps: (1 | -1)[]) => {
    const went: unknown[] = [];
    for (const by of steps) went.push((await recall('t1', by)) && draftOf('t1'));
    return went;
  };

  it('goes from the newest to the oldest, and back to the unsent message', async () => {
    setDraft('t1', 'unsent');
    expect(await go(-1, 1, 1, 1, -1, -1, -1)).toEqual([
      false,
      'see a log',
      'older',
      false,
      'see a log',
      'unsent',
      false,
    ]);
  });

  it('keeps what was changed on the way, and sends it as the next message', async () => {
    await go(1);
    setDraft('t1', 'see a log again');
    expect(await go(1, -1)).toEqual(['older', 'see a log again']);
    await sendDraft('t1');
    expect(h.request).toHaveBeenLastCalledWith('conversation:send', {
      taskId: 't1',
      text: 'see a log again',
      pasted: log.pasted,
    });
    expect(draftOf('t1')).toBe('');
    // Sent, it begins at the newest again.
    expect(await go(1)).toEqual(['see a log']);
  });

  it('puts each in the box in one step, the first too', async () => {
    const drafts = await statesSeen(useDrafts, () => go(1, 1, -1, -1));
    expect(
      drafts.map((all) => {
        const { message, recall: recalled } = draftIn(all, 't1');
        return [message.text, recalled?.at];
      }),
    ).toEqual([
      ['see a log', 1],
      ['older', 2],
      ['see a log', 1],
      ['', undefined],
    ]);
  });

  it('takes a press while the list is still read as one more step', async () => {
    await Promise.all([recall('t1', 1), recall('t1', 1)]);
    expect(draftOf('t1')).toBe('older');
  });
});
