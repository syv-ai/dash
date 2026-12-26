import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/db/DatabaseService', () => ({ databaseService: { getListedProjects: () => [] } }));

import { ipcMain } from 'electron';
import { htmlPages } from '@main/services/editor';
import { registerEditorIpc } from '../editorIpc';

registerEditorIpc();
const handlers = new Map<string, (event: unknown, args: unknown) => unknown>([
  ...vi.mocked(ipcMain.handle).mock.calls,
  ...vi.mocked(ipcMain.on).mock.calls,
] as never);

let nextId = 1;
const windowPage = () => Object.assign(new EventEmitter(), { id: nextId++ });
const serve = async (sender: EventEmitter) => {
  const answer = await handlers.get('editor:servePage')!(
    { sender },
    { html: '<p>hi</p>', version: 'a' },
  );
  return (answer as { data: { address: string } }).data.address;
};
const served = (address: string) => htmlPages.respond(address).status === 200;

it('a page is served until the window drops it, or its own page ends', async () => {
  const sender = windowPage();
  const [dropped, left] = [await serve(sender), await serve(sender)];
  handlers.get('editor:dropPage')!({ sender }, { address: dropped });
  expect([served(dropped), served(left)]).toEqual([false, true]);
  sender.emit('did-navigate');
  expect(served(left)).toBe(false);
});

it('another window does not drop it', async () => {
  const address = await serve(windowPage());
  handlers.get('editor:dropPage')!({ sender: windowPage() }, { address });
  expect(served(address)).toBe(true);
});
