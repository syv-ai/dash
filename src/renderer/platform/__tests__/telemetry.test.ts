import { afterEach, expect, it, vi } from 'vitest';
import { IpcFailure } from '../ipc';
import { reportError } from '../telemetry';

afterEach(() => vi.unstubAllGlobals());

it("reports a failed call's stack without its message, which main withholds", () => {
  const invoke = vi.fn(async (_channel: string, _report: { message: string; stack: string }) => ({
    success: true,
  }));
  vi.stubGlobal('window', { electronAPI: { invoke } });
  const words = "fatal: invalid reference: 'secret-plan'\n    at secretStep (/hook.js:1:2)";
  reportError('window', new IpcFailure(words, 'UNKNOWN'));
  const [, report] = invoke.mock.calls[0]!;
  expect(report.message).toBe(words);
  expect(report.stack).not.toContain('secret');
  expect(report.stack).toContain('\n    at ');
});
