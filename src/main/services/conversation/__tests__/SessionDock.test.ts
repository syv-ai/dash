import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typedMessage, type Message } from '@shared/message';
import type { Dock, PanelAction } from '@shared/conversation/dock';
import type { StopName } from '@shared/conversation/keyedStops';
import type { Panel } from '@shared/conversation/panel';
import { SessionDock, type DockSession } from '../SessionDock';
import { FakeKeyed } from './helpers/fakeKeyed';
import { FakeList } from './helpers/fakeList';
import { FakePane } from './helpers/fakePane';
import { FakeSession, NAME } from './helpers/fakeSession';

const pastedMessage = (text: string): Message => ({
  text,
  pasted: [{ start: 0, end: text.length }],
});

let session: FakeSession;
/** What is on screen: the session, or a list it opened. */
let shown: Pick<FakeList, 'screen' | 'write'>;
let outcome: Awaited<ReturnType<DockSession['open']>>;
let hooks: Parameters<DockSession['open']>[0];
let docks: Dock[];
let dock: SessionDock;

const onUnread = vi.fn((_panel: Panel) => {});
const opened = vi.fn();
const closed = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  opened.mockReset();
  closed.mockReset();
  session = new FakeSession();
  shown = session;
  outcome = 'attached';
  docks = [];
  onUnread.mockReset();
  dock = new SessionDock(
    {
      open: async (given) => {
        opened();
        hooks = given;
        return outcome;
      },
      close: closed,
      screen: async () => shown.screen(),
      write: (keys) => {
        shown.write(keys);
        hooks.onOutput();
      },
      name: () => NAME,
    },
    (next) => docks.push(next),
    onUnread,
  );
});

afterEach(() => {
  dock.close();
  vi.useRealTimers();
});

/** The session draws, and stands still after. */
async function draws(change: () => void = () => {}): Promise<void> {
  change();
  hooks.onOutput();
  await vi.advanceTimersByTimeAsync(2_000);
}

/** An input's end, its waits run through. */
async function done(input: Promise<void>): Promise<unknown> {
  const end = input.then(
    () => 'done',
    (err: unknown) => (err as { reason?: unknown }).reason ?? err,
  );
  await vi.advanceTimersByTimeAsync(30_000);
  return end;
}

const kinds = () => docks.map(({ kind }) => kind);
/** Each message given back, as it was shown before its box was emptied. */
const givenBack = () =>
  docks.flatMap((d) =>
    d.kind === 'compose' && d.draft ? [{ text: d.draft, pasted: d.pasted }] : [],
  );
const openPanel = () => {
  if (dock.state.kind !== 'panel') throw new Error(`The dock shows ${dock.state.kind}`);
  return dock.state;
};

describe('attaching', () => {
  it('shows the message box once the session has drawn', async () => {
    await dock.open();
    await draws();
    expect(dock.state).toMatchObject({ kind: 'compose', busy: false, mode: 'manual mode' });
  });

  it('is one attach, however often it is asked for meanwhile', async () => {
    await Promise.all([dock.open(), dock.open()]);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('is attached again when a restart takes its client as it attaches', async () => {
    opened.mockImplementationOnce(() => dock.reopen());
    await dock.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toHaveBeenCalledTimes(2);
    dock.reopen();
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toHaveBeenCalledTimes(3);
  });

  it('waits to switch without a word in between, however often it is tried', async () => {
    outcome = 'switching';
    await dock.open();
    await dock.open();
    await dock.open();
    expect(kinds()).toEqual(['switching']);
    outcome = 'attached';
    await dock.open();
    expect(dock.state.kind).toBe('starting');
  });

  it('says why when it failed, and starts over when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    opened.mockImplementationOnce(() => {
      throw new Error('no such job');
    });
    await dock.open();
    expect(dock.state).toEqual({ kind: 'detached', problem: 'no such job' });
    await dock.open();
    await draws();
    expect(dock.state.kind).toBe('compose');
  });

  it('is detached once its client exits', async () => {
    await dock.open();
    await draws();
    hooks.onExit();
    expect(dock.state).toEqual({ kind: 'detached', problem: null });
  });

  it('is on its way, not detached, when its own start took the last client away', async () => {
    await dock.open();
    await draws();
    // As the attach itself does, before anything else.
    opened.mockImplementationOnce(() => dock.lost());
    await dock.open();
    expect(dock.state.kind).toBe('starting');
    dock.lost();
    expect(dock.state.kind).toBe('detached');
  });

  it("does not show a restarted session's old screen, in the terminal's own look", async () => {
    await dock.open();
    const old = { lines: ['⏺ Hi.', '─'.repeat(40), '❯ '], cursor: { x: 2, y: 2 } };
    const screen = vi.spyOn(session, 'screen').mockReturnValue(old);
    await draws();
    await draws();
    expect(dock.state.kind).toBe('starting');
    screen.mockRestore();
    await draws();
    expect(dock.state.kind).toBe('compose');
  });

  it('publishes nothing once closed, and lets its session go', async () => {
    await dock.open();
    await draws();
    const before = docks.length;
    dock.close();
    expect(hooks.isWanted()).toBe(false);
    await draws(() => session.open());
    expect(docks).toHaveLength(before);
    expect(closed).toHaveBeenCalled();
  });
});

describe('what it shows', () => {
  beforeEach(async () => {
    await dock.open();
    await draws();
  });

  it('is read while output never pauses', async () => {
    session.busy = true;
    for (let i = 0; i < 15; i++) {
      hooks.onOutput();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(dock.state).toMatchObject({ kind: 'compose', busy: true });
  });

  it('names each prompt anew, and a list the same as its rows change', async () => {
    await draws(() => session.open());
    const { rev } = openPanel();
    await draws(() => (session.prompt = null));
    await draws(() => session.open());
    const again = openPanel().rev;
    expect(again).not.toBe(rev);
    await draws(() => {
      session.prompt = null;
      session.list = 0;
    });
    const list = openPanel().rev;
    expect(list).not.toBe(again);
    await draws(() => (session.list = 1));
    expect(openPanel().rev).toBe(list);
  });

  it("gives back a long paste's own words, which Claude Code shows as a placeholder", async () => {
    const message = pastedMessage('line\n'.repeat(30));
    expect(await done(dock.send(message))).toBe('done');
    await draws(() => (session.draft = '[Pasted text #1 +30 lines]'));
    expect(givenBack()).toEqual([]); // Nothing was interrupted: not the person's.
    expect(session.draft).not.toBe('');
    expect(await done(dock.interrupt())).toBe('done');
    expect(givenBack()).toEqual([message]);
  });

  it('gives back a message as it was sent, not as the box wraps it', async () => {
    const message = `see ${'word '.repeat(80)}\n  - and this`;
    expect(await done(dock.send(typedMessage(message)))).toBe('done');
    expect(await done(dock.interrupt())).toBe('done');
    await draws(() => (session.draft = message.replace('word word ', 'word\nword ')));
    expect(givenBack()).toEqual([typedMessage(message)]);
  });

  it('gives back a queued message and a long paste, each in its own words', async () => {
    const paste = 'line\n'.repeat(30);
    expect(await done(dock.send(pastedMessage(paste)))).toBe('done');
    expect(await done(dock.send(typedMessage('and a short one')))).toBe('done');
    expect(await done(dock.interrupt())).toBe('done');
    await draws(() => (session.draft = '[Pasted text #1 +30 lines]\nand a short one'));
    expect(givenBack()).toEqual([
      { text: `${paste}\nand a short one`, pasted: [{ start: 0, end: paste.length }] },
    ]);
  });

  it('says the box is empty once what was given back was sent', async () => {
    expect(await done(dock.interrupt())).toBe('done');
    await draws(() => (session.draft = 'fix it'));
    expect(await done(dock.send(typedMessage('fix it')))).toBe('done');
    expect(dock.state).toMatchObject({ kind: 'compose', draft: '' });
  });

  it('takes back what is queued, and nothing once the turn has taken it', async () => {
    const queue = async (...texts: string[]) => {
      for (const text of texts) expect(await done(dock.send(typedMessage(text)))).toBe('done');
      await draws(() => (session.queued = texts));
    };
    await queue('one', 'two');
    expect(dock.state).toMatchObject({ queued: true, draft: '' });
    expect(await done(dock.takeBack())).toBe('done');
    expect(givenBack()).toEqual([typedMessage('one\ntwo')]);
    await queue('three');
    session.queued = [];
    expect(await done(dock.takeBack())).toBe('done');
    expect(dock.state).toMatchObject({ queued: false, draft: '' });
    expect(givenBack()).toHaveLength(1);
  });

  it('leaves nothing it gave back in the box, so the turn can still be interrupted', async () => {
    session.busy = true;
    await draws(() => (session.queued = ['one']));
    expect(await done(dock.takeBack())).toBe('done');
    expect(session.draft).toBe('');
    expect(dock.state).toMatchObject({ kind: 'compose', busy: true, draft: '' });
    expect(await done(dock.interrupt())).toBe('done');
    expect(session.busy).toBe(false);
  });

  it('shows a prompt that waits behind text in the box, and keeps the text', async () => {
    await draws(() => {
      session.draft = 'left in the terminal\nand more';
      session.open();
    });
    expect(openPanel().panel.title).toBe('Permission Required: Bash command');
    expect(givenBack().map(({ text }) => text)).toEqual(['left in the terminal\nand more']);
    expect(session.sent).toEqual([]);
  });

  it('gives up on a box that will not empty, until it holds something else', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await done(dock.interrupt());
    session.deaf = true;
    const write = vi.spyOn(session, 'write');
    await draws(() => (session.draft = 'fix it'));
    await vi.advanceTimersByTimeAsync(60_000);
    const tried = write.mock.calls.length;
    await draws();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(write).toHaveBeenCalledTimes(tried);
    session.deaf = false;
    await draws(() => (session.draft = 'fix that'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.draft).toBe('');
  });

  it('names a prompt anew that reads as the one just answered', async () => {
    await draws(() => session.open());
    const { rev } = openPanel();
    session.following = 1;
    const both = [1, 2].map(() => dock.act(rev, { do: 'pick', keys: ['1'] }));
    expect(await Promise.all(both.map(done))).toEqual(['done', 'STALE']);
    expect(session.answered).toHaveLength(1);
    expect(openPanel().rev).not.toBe(rev);
  });

  it('holds a screen it cannot read until that has stood, then reports it once', async () => {
    const unknown = { lines: ['claude: hi', ` ${NAME}`, 'Something new'], cursor: { x: 0, y: 2 } };
    vi.spyOn(session, 'screen').mockReturnValue(unknown);
    hooks.onOutput();
    await vi.advanceTimersByTimeAsync(500);
    expect(dock.state.kind).toBe('compose');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(openPanel().panel).toMatchObject({ fidelity: 'plain' });
    expect(openPanel().panel.raw).toContain('Something new');
    await draws();
    expect(onUnread).toHaveBeenCalledTimes(1);
  });
});

it('attaches again, once, for a prompt its editor left half drawn', async () => {
  await dock.open();
  await draws();
  const left = [' ', 'ctrl+g to edit in Editor · done: plan saved · esc to cancel', ` ${NAME}`];
  const screen = vi.spyOn(session, 'screen');
  screen.mockReturnValue({ lines: left, cursor: { x: 0, y: 2 } });
  await draws();
  expect(opened).toHaveBeenCalledTimes(2);
  await draws();
  expect(opened).toHaveBeenCalledTimes(2);
  screen.mockRestore();
  await draws(() => session.open());
  expect(openPanel().panel.items).not.toEqual([]);
});

describe("a command's panel, which stays open after an answer", () => {
  beforeEach(async () => {
    await dock.open();
    await draws();
  });
  const open = (state?: Parameters<FakeSession['openSetting']>[0]) =>
    draws(() => session.openSetting(state));
  const pick = (key: string) => done(dock.act(openPanel().rev, { do: 'pick', keys: [key] }));
  const chosen = () =>
    openPanel().panel.items.flatMap((item) =>
      item.kind === 'option' && item.selected ? [item.key] : [],
    );

  it('shows once, when it has loaded', async () => {
    const before = docks.length;
    session.openSetting({ says: 'Loading…' });
    hooks.onOutput();
    await vi.advanceTimersByTimeAsync(700);
    expect(docks).toHaveLength(before);
    session.openSetting();
    hooks.onOutput();
    await vi.advanceTimersByTimeAsync(200);
    expect(docks.slice(before)).toHaveLength(1);
    expect(chosen()).toEqual(['1']);
  });

  it('shows as it is when it goes on loading, however often it draws', async () => {
    session.openSetting({ says: 'Loading…' });
    for (let i = 0; i < 35; i++) {
      hooks.onOutput();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(openPanel().panel.raw).toContain('Loading…');
  });

  it('is the same one with another choice, once that is saved', async () => {
    await open();
    const { rev } = openPanel();
    session.settles = (picked) => {
      session.openSetting({ says: 'Saving…' });
      setTimeout(() => {
        session.openSetting({ chosen: picked });
        hooks.onOutput();
      }, 500);
    };
    const before = docks.length;
    expect(await pick('2')).toBe('done');
    expect(docks.slice(before)).toHaveLength(1);
    expect(openPanel()).toMatchObject({ rev, outcome: 'changed' });
    expect(chosen()).toEqual(['2']);
  });

  it('says when nothing came of an answer, and takes the next', async () => {
    await open();
    const { rev } = openPanel();
    const settles = session.settles;
    session.settles = () => {};
    expect(await pick('2')).toBe('done');
    expect(openPanel()).toMatchObject({ rev, outcome: 'nothing' });
    expect(await pick('1')).toBe('done');
    expect(openPanel()).toMatchObject({ rev, outcome: 'already' });
    session.settles = settles;
    expect(await pick('2')).toBe('done');
    expect(openPanel()).toMatchObject({ rev, outcome: 'changed' });
  });

  it('is answered by number while its keyboard is on its tabs', async () => {
    await open({ onTabs: true });
    expect(await pick('2')).toBe('done');
    expect(chosen()).toEqual(['2']);
  });
});

describe("a list's tabs", () => {
  const row = (title: string) => `${title}, private · 1d ago`;
  const counts = () => openPanel().panel.tabs.map(({ count }) => count);
  const onTab = () => openPanel().panel.tabs.find(({ selected }) => selected)?.name;
  let list: FakeList;

  const opens = async (titles: string[], shared?: string[], ms = 30_000) => {
    list = new FakeList(titles, shared);
    await dock.open();
    shown = list;
    hooks.onOutput();
    await vi.advanceTimersByTimeAsync(ms);
  };

  it('are each looked at for how many they hold, which only shows as counts', async () => {
    await opens(['The plan', 'Notes'].map(row), [row('Theirs')]);
    expect(counts()).toEqual([2, 2, 1]);
    expect(list.tab).toBe(0);
    const tabsShown = docks.flatMap((d) =>
      d.kind === 'panel' ? d.panel.tabs.filter(({ selected }) => selected) : [],
    );
    expect(new Set(tabsShown.map(({ name }) => name))).toEqual(new Set(['All']));
    expect(new Set(docks.map((d) => (d.kind === 'panel' ? d.rev : 1)))).toEqual(new Set([1]));
  });

  it('are counted on from where the person, who goes first, broke in', async () => {
    await opens(['The plan'].map(row), [], 200);
    expect(counts()).toContain(undefined);
    expect(await done(dock.act(openPanel().rev, { do: 'tab', name: 'Mine' }))).toBe('done');
    expect(onTab()).toBe('Mine');
    expect(counts()).toEqual([1, 1, 0]);
  });

  it('keep their counts while a menu is open over them', async () => {
    await opens(['The plan'].map(row));
    await draws(() => (list.menuOf = 'The plan'));
    expect(openPanel().panel).toMatchObject({ tabs: [], over: { detail: 'private · 1d ago' } });
    const before = docks.length;
    await done(dock.act(openPanel().rev, { do: 'cancel' }));
    expect(docks[before]).toMatchObject({
      panel: { tabs: [{ count: 1 }, { count: 1 }, { count: 1 }] },
    });
  });

  it('are left alone where the rows are no things to count', async () => {
    await opens(['Sonnet', 'Opus']);
    expect(counts()).toEqual([undefined, undefined, undefined]);
  });
});

describe('a panel worked with keys that is slow to draw them', () => {
  let keyed: FakeKeyed;
  const opens = async (kind: FakeKeyed['kind']) => {
    keyed = new FakeKeyed(kind);
    await dock.open();
    keyed.onOutput = () => hooks.onOutput();
    shown = keyed;
    await draws();
    return openPanel().rev;
  };
  const named = (label: string, kind: StopName['kind'], nth = 0) => ({ kind, label, nth });
  /** Two actions, the second `ms` after the first. */
  const both = async (rev: number, ms: number, ...actions: [PanelAction, PanelAction]) => {
    const first = dock.act(rev, actions[0]);
    await vi.advanceTimersByTimeAsync(ms);
    return Promise.all([done(first), done(dock.act(rev, actions[1]))]);
  };

  it.each([20, 150, 250])('presses each row that was clicked, %i ms apart', async (ms) => {
    const rev = await opens('list');
    const space = (row: string) =>
      ({ do: 'use', item: named(row, 'row'), chord: 'space' }) as const;
    expect(await both(rev, ms, space('row 2'), space('row 4'))).toEqual(['done', 'done']);
    expect(keyed.log).toEqual(['space on row 2', 'space on row 4']);
    expect(await done(dock.act(rev, space('row 0')))).toBe('done');
    expect(keyed.log.at(-1)).toBe('space on row 0');
    expect(await done(dock.act(rev, space('row 11')))).toBe('STALE');
  });

  it('answers one form with a double click, not the next of the same title', async () => {
    const rev = await opens('form');
    const accept = { do: 'use', item: named('Accept', 'choice'), chord: 'enter' } as const;
    expect(await both(rev, 180, accept, accept)).toEqual(['done', 'STALE']);
    expect(keyed.log).toEqual(['Accept form 1']);
    expect(openPanel().rev).not.toBe(rev);
    const decline = { do: 'use', item: named('Decline', 'choice'), chord: 'enter' } as const;
    expect(await done(dock.act(openPanel().rev, decline))).toBe('done');
    expect(keyed.log.at(-1)).toBe('Decline form 2');
  });

  it('does not answer the next form by a double click where both read the same', async () => {
    const rev = await opens('form');
    keyed.asks = ['Say hello?', 'Say hello?'];
    const accept = { do: 'use', item: named('Accept', 'choice'), chord: 'enter' } as const;
    expect(await both(rev, 180, accept, accept)).toEqual(['done', 'STALE']);
    expect(keyed.log).toEqual(['Accept form 1']);
  });

  it('takes the next form for another, though nobody answered the first', async () => {
    const rev = await opens('form');
    await draws(() => (keyed.at = 2));
    expect(openPanel().rev).toBe(rev);
    keyed.form = 2;
    expect(await done(dock.act(rev, { do: 'press', chord: '↓' }))).toBe('STALE');
    expect(openPanel().rev).not.toBe(rev);
  });

  it('counts keys that end in Enter as an answer', async () => {
    const rev = await opens('form');
    await draws(() => (keyed.at = 2));
    const press = { do: 'press', chord: '↓ enter' } as const;
    expect(await both(rev, 180, press, press)).toEqual(['done', 'STALE']);
    expect(keyed.log).toEqual(['Accept form 1']);
  });

  it('sets a slider to the value asked for last', async () => {
    const rev = await opens('slider');
    expect(await both(rev, 100, { do: 'slide', to: 6 }, { do: 'slide', to: 2 })).toEqual([
      'done',
      'done',
    ]);
    expect(keyed.slider).toBe(2);
  });

  it('presses nothing where the keyboard never gets to the item', async () => {
    const rev = await opens('list');
    vi.spyOn(keyed, 'write').mockImplementation(() => {});
    const item = named('row 3', 'row');
    expect(await done(dock.act(rev, { do: 'use', item, chord: 'space' }))).toBe('NOT_TAKEN');
    expect(keyed.log).toEqual([]);
  });
});

describe('input', () => {
  beforeEach(async () => {
    await dock.open();
    await draws();
  });

  it('goes in one at a time, and shows only what it left', async () => {
    const before = docks.length;
    const both = Promise.all([dock.send(typedMessage('one')), dock.send(typedMessage('two'))]).then(
      () => {},
    );
    expect(await done(both)).toBe('done');
    expect(session.sent).toEqual(['one', 'two']);
    expect(docks).toHaveLength(before);
  });

  it('goes on after one that was refused', async () => {
    await draws(() => session.open());
    const refused = dock.send(typedMessage('over a prompt'));
    const { rev } = openPanel();
    const answered = dock.act(rev, { do: 'pick', keys: ['1'] });
    expect(await done(refused)).toBe('PROMPT_OPEN');
    expect(await done(answered)).toBe('done');
    expect(session.answered).toEqual([{ typed: '1', note: null }]);
  });

  it('answers only the prompt it was meant for, with an option that has', async () => {
    await draws(() => session.open());
    const { rev } = openPanel();
    expect(await done(dock.act(rev - 1, { do: 'pick', keys: ['1'] }))).toBe('STALE');
    expect(await done(dock.act(rev, { do: 'pick', keys: ['7'] }))).toBe('STALE');
    expect(session.answered).toEqual([]);
  });

  it("puts a note's lines on the one line it has", async () => {
    await draws(() => session.open());
    const { rev } = openPanel();
    const note = 'not that\n\n  but this';
    expect(await done(dock.act(rev, { do: 'pick', keys: ['1'], note }))).toBe('done');
    expect(session.answered).toEqual([{ typed: '1', note: 'not that but this' }]);
  });

  it('closes a prompt, and works a list by its keys', async () => {
    await draws(() => session.open());
    expect(await done(dock.act(openPanel().rev, { do: 'cancel' }))).toBe('done');
    expect(dock.state.kind).toBe('compose');
    await draws(() => (session.list = 0));
    const { rev } = openPanel();
    expect(await done(dock.act(rev, { do: 'press', chord: '↓' }))).toBe('done');
    expect(session.list).toBe(1);
    expect(await done(dock.act(rev, { do: 'press', chord: 'hyper+q' }))).toBe('NOT_TAKEN');
    expect(await done(dock.act(rev, { do: 'cancel' }))).toBe('done');
    expect(session.list).toBeNull();
  });
});

describe("a mod's pane", () => {
  const ROWS = ['Runs', 'A [ Run ]', 'B [ Run ]', 'C [ Run ]'];
  const CLOSE = 3;
  const openPane = async (pane = new FakePane(ROWS)) => {
    shown = pane;
    await dock.open();
    await draws();
    return pane;
  };
  /** The person presses the button at that place, on the pane they saw. */
  const press = (at: number, lines = [...ROWS, 'close panel']) =>
    done(dock.pressInPane({ lines, at }));

  it('shows with the message box, and goes as it is closed', async () => {
    const pane = await openPane();
    expect(dock.state).toMatchObject({ kind: 'compose', pane: [...ROWS, 'close panel'] });
    expect(await press(CLOSE)).toBe('done');
    expect(pane.pressed).toEqual(['close panel']);
    expect(dock.state).toMatchObject({ kind: 'compose', pane: null });
  });

  it.each([-1, 0, 1])(
    'presses the button meant, and gives the message box the keyboard back (it starts at %i)',
    async (startsAt) => {
      const pane = await openPane();
      pane.startsAt = startsAt;
      expect(await press(1)).toBe('done');
      expect(pane).toMatchObject({ pressed: ['B [ Run ]'], hasKeyboard: false, boxed: '' });
    },
  );

  it('refuses once on one that had the keyboard unseen, which then gave it away', async () => {
    const pane = await openPane(new FakePane(ROWS, true));
    pane.suggests = 'run the tests';
    expect(await press(1)).toBe('NOT_TAKEN');
    expect(pane).toMatchObject({ pressed: [], sent: [], boxed: '', hasKeyboard: false });
    expect(await press(1)).toBe('done');
    expect(pane).toMatchObject({ pressed: ['B [ Run ]'], sent: [], boxed: '' });
  });

  it.each(
    [800, 1_000].flatMap((ms) =>
      [-1, 0].flatMap((startsAt) => [false, true].map((isDialog) => ({ ms, startsAt, isDialog }))),
    ),
  )('sends nothing and presses no other in a session that stalls: %j', async (stalled) => {
    const { ms, startsAt, isDialog } = stalled;
    const pane = await openPane(new FakePane(ROWS, isDialog));
    pane.suggests = 'run the tests';
    pane.startsAt = startsAt;
    for (const at of [0, 1]) {
      pane.stall(ms, () => hooks.onOutput());
      const before = pane.pressed.length;
      const end = await press(at);
      const meant = end === 'done' ? [ROWS[at + 1]] : [];
      expect(pane.pressed.slice(before)).toEqual(meant);
      expect(pane).toMatchObject({ sent: [], boxed: '' });
    }
  });

  it('sends nothing in one that stalls for longer than a press looks', async () => {
    const pane = await openPane(new FakePane(ROWS, true));
    pane.suggests = 'run the tests';
    pane.stall(3_000, () => hooks.onOutput());
    expect(await press(1)).toBe('NOT_TAKEN');
    expect(pane).toMatchObject({ pressed: [], sent: [] });
    expect(await press(1)).toBe('done');
    expect(pane).toMatchObject({ pressed: ['B [ Run ]'], sent: [] });
  });

  it('goes past fields that look alike', async () => {
    const rows = ['Form', '<Type here>', '<Type here>', '[ Save ]'];
    const pane = await openPane(new FakePane(rows));
    expect(await press(0, [...rows, 'close panel'])).toBe('done');
    expect(pane.pressed).toEqual(['[ Save ]']);
  });

  it('presses nothing where a row went since the person saw it', async () => {
    const pane = await openPane();
    pane.rows = ROWS.filter((row) => !row.startsWith('A'));
    expect(await press(1)).toBe('STALE');
    expect(pane).toMatchObject({ pressed: [], boxed: '' });
  });

  it.each([1, 2])('presses nothing where a row goes before Tab %i', async (tab) => {
    const pane = await openPane();
    pane.before[tab] = () => (pane.rows = ROWS.filter((row) => !row.startsWith('A')));
    expect(await press(1)).toBe('STALE');
    expect(pane).toMatchObject({ pressed: [], hasKeyboard: false });
  });

  it('presses nothing on another pane with the same button', async () => {
    const pane = await openPane(new FakePane(['Set up', 'Delete the files?', '[ OK ]']));
    pane.rows = ['Set up', 'Reset the branch?', '[ OK ]'];
    const seen = ['Set up', 'Delete the files?', '[ OK ]', 'close panel'];
    expect(await press(0, seen)).toBe('STALE');
    expect(await press(1, seen)).toBe('STALE');
    expect(pane.pressed).toEqual([]);
  });

  it('presses on one whose clock goes on meanwhile', async () => {
    const pane = await openPane(new FakePane(['Timer', '00:12 ███░', '[ Stop ]']));
    pane.rows = ['Timer', '00:15 ████', '[ Stop ]'];
    pane.before[1] = () => (pane.rows = ['Timer', '00:16 done soon', '[ Stop ]']);
    expect(await press(0, ['Timer', '00:12 ███░', '[ Stop ]', 'close panel'])).toBe('done');
    expect(pane.pressed).toEqual(['[ Stop ]']);
  });

  it('presses nothing on a prompt that opens on the way', async () => {
    const pane = await openPane();
    pane.before[1] = () => (pane.isAsking = true);
    expect(await press(0)).toBe('PROMPT_OPEN');
    expect(pane.pressed).toEqual([]);
    expect(dock.state.kind).toBe('panel');
  });

  it('gives up in seconds on one that never stands still', async () => {
    const pane = await openPane();
    // Its keys never arrive.
    pane.write = () => {};
    const redraws = setInterval(() => hooks.onOutput(), 30);
    let end: unknown;
    void dock.pressInPane({ lines: [...ROWS, 'close panel'], at: 0 }).catch((err) => (end = err));
    await vi.advanceTimersByTimeAsync(8_000);
    clearInterval(redraws);
    expect(end).toMatchObject({ reason: 'NOT_TAKEN' });
  });
});
