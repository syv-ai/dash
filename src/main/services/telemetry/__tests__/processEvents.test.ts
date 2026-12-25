import { EventEmitter } from 'node:events';
import type { App } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setFaultSink } from '@shared/caught';
import { reportLostProcesses } from '../processEvents';

const app = new EventEmitter();
const capture = vi.fn();
let quitting = false;
reportLostProcesses(app as unknown as App, capture, () => quitting);

beforeEach(() => {
  quitting = false;
  capture.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const rendererGone = (reason: string) =>
  app.emit('render-process-gone', {}, {}, { reason, exitCode: 5 });
const childGone = (type: string, reason: string) =>
  app.emit('child-process-gone', {}, { type, reason, name: 'Dash git', serviceName: 'secret' });

it("sends a lost process's kind and reason, and no name", () => {
  rendererGone('crashed');
  childGone('GPU', 'oom');
  childGone('Utility', 'killed');
  childGone('Zygote', 'launch-failed');
  expect(capture.mock.calls).toEqual([
    ['process_gone', { kind: 'renderer', reason: 'crashed' }],
    ['process_gone', { kind: 'gpu', reason: 'oom' }],
    ['process_gone', { kind: 'utility', reason: 'killed' }],
    ['process_gone', { kind: 'other', reason: 'launch-failed' }],
  ]);
});

it('sends nothing for a clean exit, nor for one Dash quits', () => {
  childGone('Utility', 'clean-exit');
  quitting = true;
  childGone('Utility', 'killed');
  rendererGone('killed');
  expect(capture).not.toHaveBeenCalled();
});

it('reports a window that stops answering, once, and a preload that throws', () => {
  const faults = vi.fn();
  setFaultSink(faults);
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  app.emit('browser-window-created', {}, window);
  window.emit('unresponsive');
  window.emit('unresponsive');
  expect(capture.mock.calls).toEqual([
    ['process_gone', { kind: 'renderer', reason: 'unresponsive' }],
  ]);
  const error = new Error('x');
  window.webContents.emit('preload-error', {}, '/secret/preload.js', error);
  expect(faults.mock.calls).toEqual([['preload', error]]);
  setFaultSink(null);
});
