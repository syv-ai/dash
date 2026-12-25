import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { caught } from '@shared/caught';
import type { RendererErrorReport } from '@shared/telemetry';
import { IpcFailure } from '../ipc';
import { installErrorReporting, reportError } from '../telemetry';

const invoke = vi.fn(async (_channel: string, _report: RendererErrorReport) => ({ success: true }));
const reports = () => invoke.mock.calls.map(([, report]) => report);

let page: EventTarget;
const fire = (type: string, fields: object) =>
  page.dispatchEvent(Object.assign(new Event(type), fields));

beforeEach(() => {
  page = Object.assign(new EventTarget(), { electronAPI: { invoke } });
  vi.stubGlobal('window', page);
});
afterEach(() => {
  invoke.mockClear();
  vi.unstubAllGlobals();
});

it("sends an error's class, code and frames, and none of its message", () => {
  const words = "fatal: invalid reference: 'secret-plan'\n    at secretStep (/hook.js:1:2)";
  reportError('window', new IpcFailure(words, 'UNKNOWN'));
  const [report] = reports();
  expect(report).toMatchObject({ source: 'window', name: 'IpcFailure', code: 'UNKNOWN' });
  expect(report!.frames[0]).toMatch(/^ {4}at /);
  expect(JSON.stringify(report)).not.toContain('secret');
});

it('reports a caught fault while installed, once however often it is caught, and no refusal', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const stop = installErrorReporting();
  const fault = new TypeError('x');
  caught('demo', fault);
  caught('demo.again', fault);
  caught('demo.wrapped', Object.assign(new Error('y'), { cause: fault }));
  caught('demo', new IpcFailure('no', 'NOT_FOUND'));
  expect(reports()).toEqual([expect.objectContaining({ source: 'demo', name: 'TypeError' })]);
  stop();
  caught('demo', new TypeError('y'));
  expect(reports()).toHaveLength(1);
  vi.restoreAllMocks();
});

it('reports a rejection nobody handled, but for a call that was given up', () => {
  const stop = installErrorReporting();
  fire('unhandledrejection', {
    reason: Object.assign(new Error('Canceled'), { name: 'Canceled' }),
  });
  fire('unhandledrejection', { reason: new DOMException('x', 'AbortError') });
  fire('unhandledrejection', { reason: new IpcFailure('no', 'NOT_FOUND') });
  expect(reports()).toEqual([expect.objectContaining({ source: 'unhandledrejection' })]);
  expect(reports()[0]!.name).toBe('IpcFailure');
  stop();
});

it('gives the place of an error event that came without its error, and not its words', () => {
  const stop = installErrorReporting();
  const place = { filename: 'file:///app.asar/dist/renderer/x.js', lineno: 3, colno: 7 };
  fire('error', { message: 'secret words', ...place });
  expect(reports()).toEqual([
    {
      source: 'window',
      name: 'Error',
      frames: ['    at ? (file:///app.asar/dist/renderer/x.js:3:7)'],
    },
  ]);
  stop();
});
