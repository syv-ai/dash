import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { caught } from '@shared/caught';

// The packaged app, with a PostHog client that only records: what boot.ts alone
// wires, as an error while main.ts loads has nothing else to be reported by.
const m = vi.hoisted(() => ({
  userData: '',
  app: null as unknown as EventEmitter,
  capture: vi.fn(),
  captureException: vi.fn(),
  flush: vi.fn(async () => {}),
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  m.app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    getPath: () => m.userData,
    getVersion: () => '1.0.0',
    getAppPath: () => '/app.asar',
  });
  return { app: m.app };
});
vi.mock('posthog-node', () => ({
  PostHog: class {
    capture = m.capture;
    captureException = m.captureException;
    flush = m.flush;
    shutdown = async () => {};
  },
}));
vi.mock('@main/utils/loginShellEnv', () => ({
  fixLaunchEnv: async () => false,
  setLaunchEnv: () => () => {},
  shellEnvFile: () => ({}),
}));

const HANDLED = ['uncaughtException', 'unhandledRejection'] as const;
const before = HANDLED.map((event) => process.listeners(event as 'uncaughtException'));
const STREAMS = [process.stdout, process.stderr];
const guards = STREAMS.map((stream) => stream.listeners('error'));
const run = () =>
  (JSON.parse(readFileSync(path.join(m.userData, 'telemetry.json'), 'utf8')) as { run: string })
    .run;
const gone = (reason: string) => m.app.emit('render-process-gone', {}, {}, { reason });
const window = () => {
  const opened = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  m.app.emit('browser-window-created', {}, opened);
  return opened;
};

beforeAll(async () => {
  m.userData = mkdtempSync(path.join(tmpdir(), 'dash-boot-test-'));
  vi.stubEnv('TELEMETRY_ENABLED', undefined);
  vi.stubEnv('DASH_TASK', '0123456789ab.outer');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await import('../boot');
});
afterAll(() => {
  HANDLED.forEach((event, i) => {
    for (const listener of process.listeners(event as 'uncaughtException')) {
      if (!before[i]!.includes(listener)) process.off(event, listener);
    }
  });
  STREAMS.forEach((stream, i) => {
    for (const listener of stream.listeners('error')) {
      if (!guards[i]!.includes(listener)) stream.off('error', listener as () => void);
    }
  });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(m.userData, { recursive: true, force: true });
});
beforeEach(() => vi.clearAllMocks());

const sources = () =>
  m.captureException.mock.calls.map(([, , props]) => (props as { source: string }).source);

it('hands nothing it starts the tag of the task it was itself started in', () => {
  expect(process.env.DASH_TASK).toBeUndefined();
});

it('reports a caught fault, and an uncaught error at once', () => {
  const fault = new TypeError('x');
  caught('demo', fault);
  caught('demo.wrapped', Object.assign(new Error('z'), { cause: fault }));
  expect(sources()).toEqual(['demo']);
  expect(m.flush).not.toHaveBeenCalled();

  const [handler] = process
    .listeners('uncaughtException')
    .filter((listener) => !before[0]!.includes(listener));
  handler!(new Error('y'), 'uncaughtException');
  expect(sources()).toEqual(['demo', 'uncaughtException']);
  expect(m.flush).toHaveBeenCalledOnce();
});

it.each([
  ['stdout', process.stdout],
  ['stderr', process.stderr],
])(
  'takes a log line nobody reads any more on %s for no error, and no other failure',
  (_, stream) => {
    expect(() => stream.emit('error', Object.assign(new Error(), { code: 'EPIPE' }))).not.toThrow();
    expect(() => stream.emit('error', new Error('disk'))).toThrow('disk');
  },
);

it('reports a lost process and a preload that throws, until the run ends', () => {
  const opened = window();
  gone('crashed');
  opened.webContents.emit('preload-error', {}, '/preload.js', new Error('x'));
  expect(m.capture.mock.calls.map(([e]) => (e as { event: string }).event)).toEqual([
    'process_gone',
  ]);
  expect(sources()).toEqual(['preload']);

  expect(run()).toBe('running');
  m.app.emit('before-quit');
  expect(run()).toBe('quitting');
  m.capture.mockClear();
  gone('killed');
  expect(m.capture).not.toHaveBeenCalled();
});

it('takes the end of a Windows session for a clean end, sends what waits, and a later before-quit leaves it', () => {
  window().emit('session-end');
  expect(m.flush).toHaveBeenCalledOnce();
  expect(run()).toBe('clean');
  m.app.emit('before-quit');
  expect(run()).toBe('clean');
});
