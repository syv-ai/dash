// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request,
  track: vi.fn(),
}));

const { Composer } = await import('../Composer');
const { draftOf, setDraft } = await import('../dockStore');

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const type = (text: string) => {
  fireEvent.change(box(), { target: { value: text, selectionStart: text.length } });
};
const press = (key: string) => fireEvent.keyDown(box(), { key });
const options = () => screen.queryAllByRole('option').map((o) => o.textContent);
const sent = () => request.mock.calls.filter(([channel]) => channel === 'conversation:send');

beforeEach(() => {
  request.mockReset().mockImplementation(async (channel: string) => {
    if (channel === 'conversation:names') {
      const model = { name: 'model', description: 'Switch model', source: 'builtin' };
      return { commands: [model], agents: [] };
    }
    if (channel === 'editor:listRepoFiles') return { files: ['src/app.ts'], dirs: [] };
    return undefined;
  });
  setDraft('t', '');
  render(<Composer taskId="t" cwd="/w" busy={false} mode={null} />);
});

it('completes a command with one Enter and sends it with the next', async () => {
  type('/mo');
  await waitFor(() => expect(options()).toEqual(['/modelSwitch model']));
  press('Enter');
  expect(draftOf('t')).toBe('/model ');
  expect(sent()).toEqual([]);
  press('Enter');
  expect(sent()).toEqual([['conversation:send', { taskId: 't', text: '/model ' }]]);
});

it('sends a command typed out in full, or one nothing matches, with one Enter', async () => {
  type('/model');
  await waitFor(() => expect(options()).toHaveLength(1));
  press('Enter');
  type('/nosuch');
  press('Enter');
  expect(sent().map(([, { text }]) => text)).toEqual(['/model', '/nosuch']);
});

it('lists files mid-sentence, and Escape leaves the text', async () => {
  type('look at @ap');
  await waitFor(() => expect(options()).toHaveLength(1));
  press('Escape');
  expect(options()).toEqual([]);
  expect(draftOf('t')).toBe('look at @ap');
});

it('opens nothing for a text put in the box from outside', async () => {
  type('@ap');
  await waitFor(() => expect(options()).toHaveLength(1));
  setDraft('t', '@ap\n\n> quoted @app\n\n');
  await waitFor(() => expect(options()).toEqual([]));
});
