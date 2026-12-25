import type { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  app: null as unknown as EventEmitter & { quit: () => void },
  ran: [] as string[],
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  m.app = Object.assign(new EventEmitter(), { quit: vi.fn(), exit: vi.fn() });
  return { app: m.app };
});
const step = vi.hoisted(() => (name: string) => () => void m.ran.push(name));
vi.mock('@main/services/appUpdate', () => ({ disposeAppUpdate: step('appUpdate') }));
vi.mock('@main/services/claude', () => ({ disposeClaude: step('claude') }));
vi.mock('@main/control', () => ({
  stopControl: () => {
    throw new TypeError('a bug');
  },
}));
vi.mock('@main/services/claude/update', () => ({ disposeClaudeUpdate: step('claudeUpdate') }));
vi.mock('@main/services/health', () => ({ disposeHealth: step('health') }));
vi.mock('@main/services/usage', () => ({ disposeUsage: step('usage') }));
vi.mock('@main/services/session', () => ({ disposeSession: step('session') }));
vi.mock('@main/lsp', () => ({ languageServers: { shutdownAll: step('lsp') } }));
vi.mock('@main/services/git', () => ({ disposeGit: step('git') }));
vi.mock('@main/services/projects', () => ({ disposeProjects: step('projects') }));
vi.mock('@main/services/ports', () => ({ disposePorts: step('ports') }));
vi.mock('@main/services/memory', () => ({ disposeMemory: step('memory') }));
vi.mock('@main/claudeContract', () => ({ flushDriftLog: step('claudeContract') }));
vi.mock('@main/services/telemetry', () => ({ disposeTelemetry: step('telemetry') }));

import { setFaultSink } from '@shared/caught';
import { installQuit } from '../quit';

it('reports a step that fails, runs the rest with telemetry last, then lets the quit through', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const faults = vi.fn((where: string) => void m.ran.push(where));
  setFaultSink(faults);
  installQuit();
  const first = { preventDefault: vi.fn() };
  m.app.emit('before-quit', first);
  await vi.waitFor(() => expect(m.app.quit).toHaveBeenCalledOnce());
  expect(first.preventDefault).toHaveBeenCalledOnce();
  expect(faults).toHaveBeenCalledWith('quit.control', expect.any(TypeError));
  expect(m.ran.indexOf('quit.control')).toBeLessThan(m.ran.indexOf('session'));
  expect(m.ran.at(-1)).toBe('telemetry');

  const second = { preventDefault: vi.fn() };
  m.app.emit('before-quit', second);
  expect(second.preventDefault).not.toHaveBeenCalled();
  setFaultSink(null);
  vi.restoreAllMocks();
});
