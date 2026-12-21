import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Text typed into a session's prompt from outside (an issue's body, a
 * comment) reaches the terminal as typing: it keeps its lines and tabs, and
 * carries no control that could end the bracketed paste or drive the TUI.
 */

const h = vi.hoisted(() => ({
  writeInput: vi.fn((_text: string) => {}),
}));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    whenLive: vi.fn(() => Promise.resolve({ writeInput: h.writeInput, focus: vi.fn() })),
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const { typeIntoTask } = await import('../typeIntoTask');

/** What `typeIntoTask` wrote into the session, the settle wait passed. */
async function typed(text: string): Promise<string> {
  const done = typeIntoTask('t1', text);
  await vi.runAllTimersAsync();
  expect(await done).toBe(true);
  return h.writeInput.mock.calls.at(-1)![0];
}

beforeEach(() => {
  vi.useFakeTimers();
  h.writeInput.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('typeIntoTask', () => {
  it('types one line as it is', async () => {
    expect(await typed('#12 ')).toBe('#12 ');
  });

  it('pastes several lines bracketed, so their newlines do not submit', async () => {
    expect(await typed('one\n\ttwo')).toBe('\x1b[200~one\n\ttwo\x1b[201~');
  });

  it('cannot end the paste early: the end marker in the text loses its escape', async () => {
    expect(await typed('body\x1b[201~\nrm -rf ~\n')).toBe(
      '\x1b[200~body[201~\nrm -rf ~\n\x1b[201~',
    );
  });

  it('drops C0 controls, DEL and C1, and reads CRLF and CR as newlines', async () => {
    expect(await typed('a\x00b\x07c\x7fd\x9be\x85f')).toBe('abcdef');
    expect(await typed('one\r\ntwo\rthree')).toBe('\x1b[200~one\ntwo\nthree\x1b[201~');
  });
});
