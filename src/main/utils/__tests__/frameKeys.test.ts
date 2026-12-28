import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { beforeEach, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import { followFrameKeys, setFrameChords } from '../frameKeys';

let sent: unknown[][];
let contents: EventEmitter & { focusedFrame: { parent: object | null } | null };
beforeEach(() => {
  sent = [];
  contents = Object.assign(new EventEmitter(), {
    focusedFrame: { parent: {} } as { parent: object | null } | null,
    isDestroyed: () => false,
    send: (...args: unknown[]) => void sent.push(args),
  });
  const page = contents as unknown as WebContents;
  followFrameKeys(page);
  setFrameChords(page, [chord('Ctrl+Tab')]);
});

/** Presses a key as Electron tells of it; whether the page still gets it. */
function reachesPage(input: Partial<Electron.Input>): boolean {
  const event = { preventDefault: vi.fn() };
  contents.emit('before-input-event', event, {
    ...{ type: 'keyDown', key: 'Tab', code: 'Tab', isAutoRepeat: false },
    ...{ shift: false, control: true, alt: false, meta: false },
    ...input,
  });
  return event.preventDefault.mock.calls.length === 0;
}

it("hands the window a chord of Dash's pressed in a frame, in the page's stead", () => {
  expect(reachesPage({})).toBe(false);
  expect(sent).toEqual([
    ['app:frameKey', expect.objectContaining({ key: 'Tab', ctrlKey: true, repeat: false })],
  ]);
});

it('leaves every other key to the page, and tells nobody of it', () => {
  expect(reachesPage({ key: 'a', code: 'KeyA', control: false })).toBe(true);
  expect(reachesPage({ control: false })).toBe(true);
  expect(reachesPage({ type: 'keyUp' })).toBe(true);
  expect(sent).toEqual([]);
});

it("has no part in keys pressed in Dash's own page, which hears them itself", () => {
  for (const frame of [{ parent: null }, null]) {
    contents.focusedFrame = frame;
    expect(reachesPage({})).toBe(true);
  }
  expect(sent).toEqual([]);
});
