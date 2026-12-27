import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';

/* What a task's dock keeps of the person's own: the message being written, while main sends and Claude Code gives back. */

const h = vi.hoisted(() => ({
  request: vi.fn((_channel: string, _arg?: unknown): Promise<unknown> => Promise.resolve()),
  confirm: vi.fn(() => Promise.resolve(true)),
  failure: vi.fn(),
  openLink: vi.fn(() => Promise.resolve()),
  openSettings: vi.fn(),
}));
vi.mock('@renderer/state/ui', () => ({
  useUi: { getState: () => ({ openSettings: h.openSettings }) },
}));
vi.mock('@renderer/platform', () => ({
  request: h.request,
  confirm: h.confirm,
  openLink: h.openLink,
  toast: { failure: h.failure },
  track: vi.fn(),
}));

const {
  draftOf,
  openCopied,
  quoteInDraft,
  recall,
  sendDraft,
  setDraft,
  switchNow,
  takeDock,
  useDocks,
} = await import('../dockStore');

const compose = (draft = ''): Dock => ({
  kind: 'compose',
  busy: false,
  queued: false,
  mode: null,
  promptComing: false,
  draft,
  pasted: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  useDocks.setState({
    docks: {},
    drafts: {},
    pasted: {},
    givenBack: {},
    attached: {},
    recalls: {},
  });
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

  it('takes a press while the list is still read as one more step', async () => {
    await Promise.all([recall('t1', 1), recall('t1', 1)]);
    expect(draftOf('t1')).toBe('older');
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

describe('a link Claude Code only copies', () => {
  const copies = {
    kind: 'option' as const,
    key: '2',
    label: 'Copy link',
    description: null,
    detail: null,
    selected: false,
    disabled: false,
    opens: false,
  };
  const panel = (...said: string[]): Dock => ({
    kind: 'panel',
    rev: 4,
    outcome: null,
    panel: {
      fidelity: 'parsed',
      title: 'Artifacts',
      from: null,
      tabs: [],
      over: null,
      onTabs: false,
      isPrompt: false,
      input: { kind: 'number', min: 1, max: 2, several: false, typed: '' },
      items: [...said.map((text) => ({ kind: 'text' as const, text })), copies],
      hints: [],
      announced: [],
      raw: [],
      cursor: null,
    },
  });
  /** Claude Code takes the pick, and its screen then says this. */
  const says = (...said: string[]) =>
    h.request.mockImplementationOnce(() => {
      takeDock('t1', panel(...said));
      return Promise.resolve();
    });

  it('opens once Claude Code says it', async () => {
    takeDock('t1', panel());
    says('Copied https://claude.ai/artifact/1');
    expect(await openCopied('t1', copies)).toBe(true);
    expect(h.request).toHaveBeenCalledWith('conversation:act', {
      taskId: 't1',
      rev: 4,
      action: { do: 'pick', keys: ['2'], label: 'Copy link' },
    });
    expect(h.openLink).toHaveBeenCalledExactlyOnceWith('https://claude.ai/artifact/1');
  });

  it('says so when Claude Code did not say it, or did not take the pick', async () => {
    takeDock('t1', panel());
    says('Copied');
    expect(await openCopied('t1', copies)).toBe(false);
    h.request.mockRejectedValueOnce(new Error('gone'));
    expect(await openCopied('t1', copies)).toBe(false);
    expect(h.failure).toHaveBeenCalledTimes(2);
    expect(h.openLink).not.toHaveBeenCalled();
  });
});
