import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Text typed into a session's prompt from outside (an issue's body, a
 * comment) reaches the terminal as typing: it keeps its lines and tabs, and
 * carries no control that could end the bracketed paste or drive the TUI.
 * A session waiting on an answer gets none of it.
 */

type ToastAction = { label: string; onClick: () => void };

const h = vi.hoisted(() => ({
  writeInput: vi.fn((_text: string) => {}),
  info: vi.fn(),
}));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    whenLive: vi.fn(() => Promise.resolve({ writeInput: h.writeInput, focus: vi.fn() })),
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: h.info, success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const { typeIntoTerminal } = await import('../typeIntoTerminal');
const { useRuntime } = await import('@renderer/state/runtime');

/** What `typeIntoTerminal` wrote into the session, the settle wait passed. */
async function typed(text: string): Promise<string> {
  const done = typeIntoTerminal('t1', text);
  await vi.runAllTimersAsync();
  expect(await done).toBe(true);
  return h.writeInput.mock.calls.at(-1)![0];
}

beforeEach(() => {
  vi.useFakeTimers();
  h.writeInput.mockClear();
  h.info.mockClear();
  useRuntime.setState({ taskActivity: {} });
});
afterEach(() => vi.useRealTimers());

describe('typeIntoTerminal', () => {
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

  it('types nothing into a session waiting on an answer, where a key could answer it', async () => {
    useRuntime.setState({ taskActivity: { t1: { state: 'waiting', detail: 'Approve Bash' } } });
    const done = typeIntoTerminal('t1', '#2 ');
    await vi.runAllTimersAsync();
    expect(await done).toBe(false);
    expect(h.writeInput).not.toHaveBeenCalled();
    expect(h.info).toHaveBeenCalledWith('The task is waiting for your answer', expect.anything());
  });

  it('types it anyway from the toast, as the waiting may be over unnoticed', async () => {
    useRuntime.setState({ taskActivity: { t1: { state: 'waiting', detail: 'Approve Bash' } } });
    const done = typeIntoTerminal('t1', 'one\ntwo\x07');
    await vi.runAllTimersAsync();
    expect(await done).toBe(false);
    const [, { action }] = h.info.mock.calls.at(-1)! as [string, { action: ToastAction }];
    expect(action.label).toBe('Type anyway');
    action.onClick();
    await vi.runAllTimersAsync();
    expect(h.writeInput).toHaveBeenCalledExactlyOnceWith('\x1b[200~one\ntwo\x1b[201~');
  });
});
