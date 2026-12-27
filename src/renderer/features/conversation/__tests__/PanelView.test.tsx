// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnswerOutcome } from '@shared/dock';
import type { Panel, PanelItem } from '@shared/panel';

/* What Claude Code asks, as controls: what each sends, and that none answers by accident. */

const actOn = vi.hoisted(() =>
  vi.fn((_taskId: string, _rev: number, _action: unknown) => Promise.resolve(true)),
);
const openCopied = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('../dockStore', () => ({
  actOn,
  openCopied,
  useDocks: (select: (state: unknown) => unknown) => select({ drafts: {} }),
}));

const { PanelView } = await import('../PanelView');
const { focusDock } = await import('../dockFocus');
const { useRuntime } = await import('@renderer/state/runtime');
const { useUi } = await import('@renderer/state/ui');

const option = (key: string, label: string): PanelItem => ({
  kind: 'option',
  key,
  label,
  description: null,
  detail: null,
  selected: false,
  disabled: false,
  opens: false,
});
const permission: Panel = {
  fidelity: 'parsed',
  title: 'Bash command',
  from: null,
  tabs: [],
  over: null,
  onTabs: false,
  isPrompt: true,
  input: { kind: 'number', min: 1, max: 2, several: false, typed: '' },
  items: [{ kind: 'quote', text: 'npm test' }, option('1', 'Yes'), option('2', 'No')],
  hints: [
    { chord: 'tab', action: 'amend' },
    { chord: 'esc', action: 'cancel' },
  ],
  announced: [],
  raw: ['Permission Required: Bash command', '> npm test'],
  cursor: null,
};

const view = (panel: Panel, outcome: AnswerOutcome | null = null) => (
  <PanelView taskId="t1" rev={4} panel={panel} outcome={outcome} />
);
const show = (panel: Panel) => render(view(panel));
/** Past the wait for keys still being typed. */
const settle = (ms = 600) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const isOff = (name: RegExp) =>
  button(name).disabled || button(name).getAttribute('aria-disabled') === 'true';
const press = (name: RegExp) => act(async () => void fireEvent.click(button(name)));

beforeEach(() => {
  vi.useFakeTimers();
  actOn.mockClear();
  openCopied.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a panel that opened while the person typed', () => {
  it('takes no answer until the keys have stopped', async () => {
    show(permission);
    await settle(500);
    fireEvent.keyDown(window, { key: '1' });
    await settle(500);
    expect(isOff(/Yes/)).toBe(true);
    await settle(100);
    expect(isOff(/Yes/)).toBe(false);
  });
});

describe('a prompt with options', () => {
  it('shows what it is about, and sends the option with its note', async () => {
    show(permission);
    await settle();
    expect(screen.getByText('npm test')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Note to go with the answer'), {
      target: { value: ' use pnpm ' },
    });
    await press(/No/);
    expect(actOn.mock.calls).toEqual([
      ['t1', 4, { do: 'pick', keys: ['2'], note: 'use pnpm', label: 'No' }],
    ]);
  });

  it('takes one answer while the last is on its way', async () => {
    let answered!: (ok: boolean) => void;
    actOn.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    show(permission);
    await settle();
    await press(/Yes/);
    expect(isOff(/No/)).toBe(true);
    await act(async () => answered(false));
    expect(isOff(/No/)).toBe(false);
  });

  it('is answered by its key, from the panel or an option but never from the note', async () => {
    show(permission);
    await settle();
    const note = screen.getByLabelText('Note to go with the answer');
    fireEvent.keyDown(note, { key: '2' });
    expect(actOn).not.toHaveBeenCalled();
    // Escape leaves the note; only from the panel does it cancel.
    fireEvent.keyDown(note, { key: 'Escape' });
    expect(actOn).not.toHaveBeenCalled();
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: '2' }));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'pick', keys: ['2'], label: 'No' });
    await act(async () => void fireEvent.keyDown(button(/Yes/), { key: 'Escape' }));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
  });

  it('has the arrow keys move among its answers, from the one chosen, and Enter is for that one', async () => {
    const chosen = { ...option('2', 'No'), selected: true };
    show({ ...permission, items: [option('1', 'Yes'), chosen, option('3', 'Later')] });
    await settle();
    const focused = () => document.activeElement?.textContent;
    const arrow = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    act(() => void focusDock(document.body));
    expect(focused()).toContain('No');
    arrow('ArrowDown');
    expect(focused()).toContain('Later');
    arrow('ArrowDown');
    expect(focused()).toContain('Later');
    arrow('Home');
    expect(focused()).toContain('Yes');
    expect(actOn).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(document.activeElement!));
    expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'pick', keys: ['1'], label: 'Yes' });
  });

  it('leaves the sideways arrows to the panel where it has a use for them', async () => {
    const tabbed = { chord: '←/→', action: 'switch' };
    show({ ...permission, hints: [tabbed] });
    await settle();
    await act(async () => void fireEvent.keyDown(button(/Yes/), { key: 'ArrowRight' }));
    expect(actOn.mock.calls).toEqual([['t1', 4, { do: 'press', chord: '→' }]]);
  });

  it('stays usable after an answer without effect, says so, and offers Enter alone', async () => {
    const hints = [
      { chord: 'enter', action: 'confirm' },
      { chord: 'esc', action: 'cancel' },
    ];
    const panel = { ...permission, isPrompt: false, hints };
    const { rerender } = show(panel);
    await settle();
    expect(screen.queryByRole('button', { name: /confirm/ })).toBeNull();
    await press(/No/);
    rerender(view(panel, 'nothing'));
    expect(screen.getByRole('status').textContent).toMatch(/^Nothing came of that/);
    expect(isOff(/Yes/)).toBe(false);
    await press(/confirm/);
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'enter' });
    rerender(view(panel, 'changed'));
    expect(screen.getByRole('status').textContent).toMatch(/took that/);
    expect(isOff(/Close/)).toBe(false);
  });

  it('has no note where the prompt takes none', () => {
    show({ ...permission, hints: [] });
    expect(screen.queryByLabelText('Note to go with the answer')).toBeNull();
  });
});

it('links an address in its words, without the full stop after it', () => {
  const text = 'This session is available at https://claude.ai/code/x.';
  show({ ...permission, items: [{ kind: 'text', text }, option('1', 'Continue')] });
  const link = screen.getByRole<HTMLAnchorElement>('link');
  expect(link.textContent).toBe('https://claude.ai/code/x');
  expect(link.closest('p')?.textContent).toBe(text);
});

it('several options go in their own order, not the order ticked', async () => {
  show({ ...permission, input: { kind: 'number', min: 1, max: 2, several: true, typed: '' } });
  await settle();
  expect(isOff(/Submit/)).toBe(true);
  for (const box of screen.getAllByRole('checkbox').reverse()) fireEvent.click(box);
  await press(/Submit/);
  expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'pick', keys: ['1', '2'], note: undefined });
});

it('Enter on Cancel is for Cancel, whatever is ticked', async () => {
  show({ ...permission, input: { kind: 'number', min: 1, max: 2, several: true, typed: '' } });
  await settle();
  fireEvent.click(screen.getAllByRole('checkbox')[0]!);
  const passed = fireEvent.keyDown(button(/Cancel/), { key: 'Enter' });
  expect(passed).toBe(true); // The browser makes it the button's click.
  expect(actOn).not.toHaveBeenCalled();
});

it('a text line submits what is written, from what stood on it', async () => {
  show({ ...permission, input: { kind: 'text', value: 'as it was' } });
  await settle();
  const box = screen.getByLabelText<HTMLTextAreaElement>('Your answer');
  expect(box.value).toBe('as it was');
  fireEvent.change(box, { target: { value: 'teal' } });
  await act(async () => void fireEvent.keyDown(box, { key: 'Enter' }));
  expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'enter', text: 'teal' });
});

it("one Dash can't read shows word for word, its keys as buttons", async () => {
  show({ ...permission, fidelity: 'plain', raw: ['Something new', '> here'], cursor: 1 });
  await settle();
  expect(screen.getByLabelText('What Claude Code shows').textContent).toBe('Something new> here');
  await press(/^↓$/);
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: '↓' });
  // The arrows are the panel's from its buttons too, which keep Enter for themselves.
  fireEvent.keyDown(button(/^↓$/), { key: 'ArrowUp' });
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: '↑' });
  const calls = actOn.mock.calls.length;
  fireEvent.keyDown(button(/^↓$/), { key: 'Enter' });
  expect(actOn).toHaveBeenCalledTimes(calls);
  // Its field passes keys on while it is empty; what is written there goes with Enter.
  const field = screen.getByLabelText('Text to type into the panel');
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: '↑' });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'enter' });
  fireEvent.change(field, { target: { value: 'plug' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'type', text: 'plug' });
});

it('one with only something to read shows that, closes with its button or Escape, and takes its keys', async () => {
  show({
    ...permission,
    title: '/btw what is this',
    isPrompt: false,
    input: { kind: 'read' },
    items: [{ kind: 'text', text: 'A repository.' }],
    hints: [
      { chord: 'c', action: 'copy' },
      { chord: 'esc', action: 'close' },
    ],
  });
  fireEvent.click(button(/^Close$/));
  expect(actOn).not.toHaveBeenCalled();
  await settle();
  screen.getByText('A repository.');
  expect(screen.queryByLabelText('What Claude Code shows')).toBeNull();
  await act(async () => void fireEvent.keyDown(button(/^Close$/), { key: 'c' }));
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'c' });
  await press(/^Close$/);
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
});

it("the Remote Control panel shows its link's QR code, which answers nothing", async () => {
  const url = 'https://claude.ai/code/session_now';
  useRuntime.setState({ remoteControlStates: { t1: { url } } });
  show({
    ...permission,
    title: 'Remote Control',
    isPrompt: false,
    items: [
      { kind: 'text', text: `This session is available in the Claude mobile app and at ${url}.` },
      option('1', 'Disconnect this session'),
      option('2', 'Copy session link'),
    ],
    hints: [{ chord: 'esc', action: 'close' }],
  });
  await settle();
  await press(/^Show QR code$/);
  expect(useUi.getState().remoteControlModalPtyId).toBe('t1');
  expect(actOn).not.toHaveBeenCalled();
});

describe('a list', () => {
  const tabs = ['All', 'Mine', 'Shared'].map((name) => ({ name, selected: name === 'Mine' }));
  const list = (titles: string[], filter = ''): Panel => ({
    ...permission,
    title: 'Artifacts',
    isPrompt: false,
    tabs,
    input: { kind: 'number', min: 1, max: titles.length, several: false, typed: '' },
    items: [
      { kind: 'search', value: filter, placeholder: 'Search artifacts…', focused: false },
      ...titles.map((title, i) => option(String(i + 1), title)),
    ],
    hints: [
      { chord: '/', action: 'search' },
      { chord: 'r', action: 'refresh' },
      { chord: 'esc', action: 'close' },
    ],
  });
  const many = Array.from({ length: 12 }, (_, i) => `Note ${i + 1}`);
  const field = () => screen.getByRole<HTMLInputElement>('textbox');
  const last = () => actOn.mock.calls.at(-1)?.[2];
  const key = (name: string) =>
    act(async () => void fireEvent.keyDown(document.activeElement!, { key: name }));
  const open = async (panel: Panel) => {
    const shown = show(panel);
    await settle();
    act(() => void focusDock(document.body));
    return shown;
  };

  it('too long for one key each is gone through with the arrows alone', async () => {
    await open(list(many));
    await key('2');
    expect(actOn).not.toHaveBeenCalled();
    await key('ArrowDown');
    await act(async () => void fireEvent.click(document.activeElement!));
    expect(last()).toEqual({ do: 'pick', keys: ['2'], label: 'Note 2' });
  });

  it('takes its letter keys for the option the keyboard is on', async () => {
    await open(list(many));
    await key('ArrowDown');
    await key('r');
    expect(last()).toEqual({ do: 'press', chord: 'r', option: '2' });
  });

  it('shows another tab by a press or a sideways arrow', async () => {
    await open(list(many));
    await key('ArrowRight');
    expect(last()).toEqual({ do: 'tab', name: 'Shared' });
    await act(async () => void fireEvent.click(screen.getByText('All', { selector: 'button *' })));
    expect(last()).toEqual({ do: 'tab', name: 'All' });
  });

  const tab = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) });

  it('is left upwards for the search, then the tabs, and entered again the same way down', async () => {
    await open(list(many));
    await key('ArrowUp');
    expect(document.activeElement).toBe(field());
    await key('ArrowUp');
    expect(document.activeElement).toBe(tab('Mine'));
    await key('ArrowDown');
    expect(document.activeElement).toBe(field());
    await key('ArrowDown');
    expect(document.activeElement).toBe(button(/Note 1$/));
  });

  it('goes to the next tab from a tab too, the keyboard along with it', async () => {
    await open(list(many));
    act(() => tab('Mine').focus());
    await key('ArrowLeft');
    expect(last()).toEqual({ do: 'tab', name: 'All' });
    expect(document.activeElement).toBe(tab('All'));
  });

  it('goes round its tabs by Tab and Shift+Tab, from the search as well', async () => {
    const { rerender } = await open(list(many));
    await key('Tab');
    expect(last()).toEqual({ do: 'tab', name: 'Shared' });
    const onShared = tabs.map(({ name }) => ({ name, selected: name === 'Shared' }));
    rerender(view({ ...list(many), tabs: onShared }));
    await key('/');
    await key('Tab');
    expect(last()).toEqual({ do: 'tab', name: 'All' });
    await act(
      async () => void fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true }),
    );
    expect(last()).toEqual({ do: 'tab', name: 'Mine' });
  });

  it('shows how many each tab holds once that is known, the keyboard left where it is', async () => {
    const { rerender } = await open(list(many));
    act(() => tab('Mine').focus());
    rerender(view({ ...list(many), tabs: tabs.map((t, i) => ({ ...t, count: i + 3 })) }));
    expect(screen.getAllByRole('radio').map((el) => el.textContent)).toEqual([
      'All3',
      'Mine4',
      'Shared5',
    ]);
    expect(document.activeElement).toBe(tab('Mine'));
  });

  it('is searched from `/`, its options off until they are what was searched for', async () => {
    const { rerender } = await open(list(many));
    await key('/');
    expect(document.activeElement).toBe(field());
    fireEvent.change(field(), { target: { value: 'plan' } });
    expect(isOff(/Note 1$/)).toBe(true);
    await settle(400);
    expect(actOn.mock.calls.map(([, , action]) => action)).toEqual([
      { do: 'search', text: 'plan' },
    ]);
    rerender(view(list(['The plan'], 'plan')));
    expect(document.activeElement).toBe(field());
    expect(isOff(/The plan/)).toBe(false);
    await key('Enter');
    expect(document.activeElement).toBe(button(/The plan/));
  });

  it('keeps the keyboard when nothing is left of it, for the next search', async () => {
    const { rerender } = await open(list(many));
    rerender(view(list([], 'zzz')));
    expect(document.activeElement).toBe(field());
    fireEvent.change(field(), { target: { value: '' } });
    await settle(400);
    expect(last()).toEqual({ do: 'search', text: '' });
  });

  it('gives the last search back when the next one failed', async () => {
    await open(list(many));
    actOn.mockResolvedValueOnce(false);
    fireEvent.change(field(), { target: { value: 'plan' } });
    await settle(400);
    expect(field().value).toBe('');
    expect(isOff(/Note 1$/)).toBe(false);
  });
});

it('a menu over a list names its row, and goes back by its button, Escape or ←', async () => {
  show({
    ...permission,
    title: 'Actions for The plan',
    isPrompt: false,
    over: { title: 'Artifacts', lines: [], detail: 'private · 1d ago' },
    items: [option('1', 'Copy link')],
    hints: [{ chord: 'esc', action: 'go back' }],
  });
  await settle();
  screen.getByRole('heading', { name: 'Actions for The plan' });
  screen.getByText('Artifacts');
  screen.getByText('private · 1d ago');
  await press(/^Back$/);
  await act(async () => void fireEvent.keyDown(button(/Copy link/), { key: 'ArrowLeft' }));
  expect(actOn.mock.calls.map(([, , action]) => action)).toEqual([
    { do: 'cancel' },
    { do: 'cancel' },
  ]);
});

it('a menu that copies a link opens it too, by its row or `o`', async () => {
  show({ ...permission, isPrompt: false, items: [option('1', 'Pin'), option('2', 'Copy link')] });
  await settle();
  await press(/Open in browser/);
  await act(async () => void fireEvent.keyDown(button(/Pin/), { key: 'o' }));
  const copies = expect.objectContaining({ key: '2', label: 'Copy link' });
  expect(openCopied.mock.calls).toEqual([
    ['t1', copies],
    ['t1', copies],
  ]);
  expect(actOn).not.toHaveBeenCalled();
});

it('text with tabs scrolls by the arrows, and gives the keyboard to its tabs from the top', async () => {
  show({
    ...permission,
    title: 'Status',
    isPrompt: false,
    tabs: ['Status', 'Usage'].map((name, i) => ({ name, selected: i === 0 })),
    input: { kind: 'read' },
    items: [{ kind: 'text', text: 'Version: 2.1.358' }],
    hints: [{ chord: 'esc', action: 'close' }],
  });
  await settle();
  act(() => void focusDock(document.body));
  await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' }));
  expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Status' }));
  await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }));
  expect(document.activeElement).toBe(button(/^Close$/));
});

it('says its facts as a list, and what follows the options under them', () => {
  const text = (words: string): PanelItem => ({ kind: 'text', text: words });
  show({
    ...permission,
    items: [
      text('Let Claude use your browser: open sites.'),
      text('Status: enabled'),
      text('cwd: /tmp'),
      text('Extension: installed'),
      option('1', 'Choose browser'),
      text('Learn more: https://code.claude.com/docs/en/chrome'),
    ],
  });
  expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual([
    'Status',
    'cwd',
    'Extension',
  ]);
  expect(screen.getAllByRole('definition').map((el) => el.textContent)).toEqual([
    'enabled',
    '/tmp',
    'installed',
  ]);
  const after = screen.getByRole('link').compareDocumentPosition(button(/Choose browser/));
  expect(after & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
});
