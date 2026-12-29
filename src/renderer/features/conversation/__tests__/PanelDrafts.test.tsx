// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dock } from '@shared/conversation/dock';
import type { Panel, PanelItem } from '@shared/conversation/panel';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

/* What is written on a panel, while the person looks at another task and its dock starts over. */

const request = vi.hoisted(() => vi.fn((_channel: string, _arg?: unknown) => Promise.resolve()));
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request,
}));

const { Dock: DockView } = await import('../Dock');
const { takeDock } = await import('../dockStore');

const option = (key: string, label: string): PanelItem => ({
  ...{ kind: 'option', key, label, description: null, detail: null },
  ...{ selected: false, disabled: false, opens: false },
});
const base: Panel = {
  ...{ fidelity: 'parsed', title: 'Asked', from: null, tabs: [], over: null, onTabs: false },
  ...{ isPrompt: true, input: { kind: 'number', min: 1, max: 2, several: false, typed: '' } },
  ...{ items: [option('1', 'Yes'), option('2', 'No')], hints: [], announced: [], raw: [] },
  cursor: null,
};
const permission = (command: string): Panel => ({
  ...base,
  items: [{ kind: 'quote', text: command }, ...base.items],
  hints: [{ chord: 'tab', action: 'amend', does: 'note' }],
});
const question: Panel = {
  ...base,
  items: [option('1', 'Red'), option('2', 'Type something.')],
  asks: {
    ...{ kind: 'questions', steps: [{ name: 'Colour', state: 'now' }], isReview: false },
    ...{ question: 'Which colour?', ownKey: '2', items: [] },
  },
};
const words: Panel = { ...base, input: { kind: 'text', value: '' }, items: [] };
const chat: Panel = {
  ...{ ...words, isPrompt: false },
  chat: { turns: [{ question: 'name a river', answer: 'The Nile.' }], notice: null },
};
const compose: Dock = {
  ...{ kind: 'compose', busy: false, queued: false, mode: null, promptComing: false, pane: null },
  ...{ draft: '', pasted: [] },
};

const says = (dock: Dock) => act(async () => takeDock('t', dock));
const asks = (rev: number, panel: Panel) => says({ kind: 'panel', rev, panel, outcome: null });
const look = () =>
  render(
    <ClipboardWriteProvider value={() => {}}>
      <DockView taskId="t" cwd="/w" />
    </ClipboardWriteProvider>,
  );
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const write = (text: string) => fireEvent.change(field(), { target: { value: text } });
/** Past the wait for keys still being typed. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(700));

beforeEach(async () => {
  vi.useFakeTimers();
  request.mockClear();
  await says(compose);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('what is written on a panel', () => {
  it.each([
    ['an answer to a question', question],
    ['a note', permission('npm test')],
    ['an answer in words', words],
    ['a question in the side chat', chat],
  ])('is there after a look at another task: %s', async (_, panel) => {
    await asks(3, panel);
    look();
    write('my own words');
    cleanup();
    look();
    expect(field().value).toBe('my own words');
    cleanup();
    // Away for longer, its dock is a new one, which counts from the start.
    await says({ kind: 'starting' });
    await asks(1, panel);
    look();
    expect(field().value).toBe('my own words');
  });

  it('is still the answer chosen, to be sent as it is', async () => {
    await asks(3, question);
    look();
    write('teal');
    cleanup();
    look();
    await settle();
    await act(async () => void fireEvent.keyDown(field(), { key: 'Enter' }));
    expect(request).toHaveBeenLastCalledWith('conversation:act', {
      taskId: 't',
      rev: 3,
      action: { do: 'pick', keys: ['2'], own: 'teal' },
    });
  });

  it('is not on the next panel, by its number or after its dock started over', async () => {
    await asks(1, permission('npm test'));
    look();
    write('only this once');
    await asks(2, permission('npm test'));
    expect(field().value).toBe('');
    write('only this once');
    await says({ kind: 'starting' });
    await asks(2, permission('rm -rf dist'));
    expect(field().value).toBe('');
  });

  it('goes with the panel, though one that reads the same comes later', async () => {
    await asks(1, permission('npm test'));
    look();
    write('only this once');
    await says(compose);
    await asks(1, permission('npm test'));
    expect(field().value).toBe('');
  });
});
