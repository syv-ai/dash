import { EventEmitter } from 'node:events';
import type { App } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { followRun } from '../processEvents';

const app = new EventEmitter();
const telemetry = {
  captureProcessGone: vi.fn(() => true),
  isEnding: () => false,
  noteQuitting: vi.fn(),
  noteSessionEnd: vi.fn(),
};
followRun(app as unknown as App, telemetry);

beforeEach(() => {
  telemetry.captureProcessGone.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const childGone = (type: string, reason: string) =>
  app.emit('child-process-gone', {}, { type, reason, name: 'Dash git', serviceName: 'secret' });

// Its other listeners are tested where they are wired, in boot.test.ts.
it("says a lost process's kind and reason, and no name; nothing for a clean exit", () => {
  app.emit('render-process-gone', {}, {}, { reason: 'crashed', exitCode: 5 });
  childGone('GPU', 'oom');
  childGone('Utility', 'killed');
  childGone('Zygote', 'launch-failed');
  childGone('Utility', 'clean-exit');
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  app.emit('browser-window-created', {}, window);
  window.emit('unresponsive');
  expect(telemetry.captureProcessGone.mock.calls).toEqual([
    [{ kind: 'renderer', reason: 'crashed' }],
    [{ kind: 'gpu', reason: 'oom' }],
    [{ kind: 'utility', reason: 'killed' }],
    [{ kind: 'other', reason: 'launch-failed' }],
    [{ kind: 'renderer', reason: 'unresponsive' }],
  ]);
});
