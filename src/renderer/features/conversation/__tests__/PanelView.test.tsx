// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Panel, PanelItem } from '@shared/panel';

/* What Claude Code asks, as controls: what each sends, and that none answers by accident. */

const actOn = vi.hoisted(() =>
  vi.fn((_taskId: string, _rev: number, _action: unknown) => Promise.resolve(true)),
);
vi.mock('../dockStore', () => ({
  actOn,
  useDocks: (select: (state: unknown) => unknown) => select({ drafts: {} }),
}));

const { PanelView } = await import('../PanelView');

const option = (key: string, label: string): PanelItem => ({
  kind: 'option',
  key,
  label,
  description: null,
  selected: false,
  disabled: false,
  opens: false,
});
const permission: Panel = {
  fidelity: 'parsed',
  title: 'Bash command',
  from: null,
  tabs: [],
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

const show = (panel: Panel) => render(<PanelView taskId="t1" rev={4} panel={panel} />);
/** Past the wait for keys still being typed. */
const settle = (ms = 600) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const isOff = (name: RegExp) =>
  button(name).disabled || button(name).getAttribute('aria-disabled') === 'true';
const press = (name: RegExp) => act(async () => void fireEvent.click(button(name)));

beforeEach(() => {
  vi.useFakeTimers();
  actOn.mockClear();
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
    expect(actOn.mock.calls).toEqual([['t1', 4, { do: 'pick', keys: ['2'], note: 'use pnpm' }]]);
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
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'pick', keys: ['2'], note: undefined });
    await act(async () => void fireEvent.keyDown(button(/Yes/), { key: 'Escape' }));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
  });

  it('has no note where the prompt takes none', () => {
    show({ ...permission, hints: [] });
    expect(screen.queryByLabelText('Note to go with the answer')).toBeNull();
  });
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
