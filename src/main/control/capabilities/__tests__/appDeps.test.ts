import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { messageAddress } from '@main/services/claude';
import { resolveEditorPath } from '@main/services/editor';
import { SummaryConflictError } from '@main/services/review';
import { activityMonitor, getServiceRunner, taskMessageLog } from '@main/services/session';
import { taskNoticeBoard } from '@main/services/tasks';
import { FolderOccupiedError } from '@main/db';
import { IpcError } from '@main/utils/errors';
import type { IpcErrorCode } from '@shared/ipcResponse';
import { projectDeps, registryDeps, reviewDeps, serviceDeps, showDeps, taskDeps } from '../appDeps';

vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));

// The capabilities' tests run on fakes; these pin what appDeps hands them for real.
describe('appDeps', () => {
  it('answers a refused folder with 409, and leaves any other error to the registry', () => {
    const { errorStatus } = registryDeps().hooks;
    expect(errorStatus?.(new FolderOccupiedError('active task "Busy" uses it'))).toBe(409);
    expect(errorStatus?.(new Error('boom'))).toBeUndefined();
  });

  it("answers an app error with its code's status, never the caller's own 401 or 403", () => {
    const { errorStatus } = registryDeps().hooks;
    const status = (code: IpcErrorCode) => errorStatus?.(new IpcError('x', code));
    expect(status('VALIDATION')).toBe(400);
    expect(status('NOT_FOUND')).toBe(404);
    expect(status('CONFLICT')).toBe(409);
    expect(status('ENV_UNREADABLE')).toBe(409);
    expect(status('UNTRUSTED_WORKSPACE')).toBe(409);
    expect(status('UNAUTHORIZED')).toBe(502);
    expect(status('GH_SIGNED_OUT')).toBe(502);
    expect(status('REMOTE')).toBe(502);
    expect(status('GH_MISSING')).toBe(503);
    expect(status('BUSY')).toBe(503);
    expect(status('UNKNOWN')).toBe(500);
  });

  it("gives the task capabilities the session registry's address, the message log and the notice board", () => {
    const deps = taskDeps();
    expect(deps.messageAddress).toBe(messageAddress);
    expect(deps.messages).toBe(taskMessageLog);
    expect(deps.notices).toBe(taskNoticeBoard);
    const sessions = new Map([['job-t', { pid: 7, messagingSocketPath: '/tmp/s.sock' }]]);
    expect(deps.messageAddress('job-t', sessions as never)).toBe('uds:/tmp/s.sock');
    expect(deps.messageAddress(null, sessions as never)).toBeNull();
  });

  it("knows a task's own turn runs beside a subagent's prompt, until its Stop", () => {
    const { isTurnRunning } = taskDeps();
    activityMonitor.register('turns', 1);
    try {
      activityMonitor.setBusy('turns');
      activityMonitor.subagentStart('turns', 'a1');
      const call = { toolName: 'Bash', toolInput: { command: 'ls' }, agentId: 'a1' };
      activityMonitor.openPermissionPrompt('turns', call, { answersReported: true });
      expect(isTurnRunning('turns')).toBe(true);
      activityMonitor.endTurn('turns', ['a1']);
      expect(isTurnRunning('turns')).toBe(false);
    } finally {
      activityMonitor.unregister('turns');
    }
  });

  it('replays a session log into a real terminal for tasks.output', async () => {
    const mirror = taskDeps().createMirror(200, 50);
    try {
      mirror.write('\x1b7\x1b8\x1b[2J\x1b[H\x1b[38;2;1;2;3mone\x1b[2;1Htwo\x1b[3;1H\x1b[1mthree');
      expect(await mirror.toPlainText(2)).toBe('two\nthree');
    } finally {
      mirror.dispose();
    }
  });

  it('keeps a return address after more messages than tasks reply remembers', () => {
    const { messages, notices } = taskDeps();
    const taskId = 'appdeps-cap';
    for (let i = 0; i < 26; i++) {
      const messageId = `m_${i}`;
      messages.recordTaskMessage(taskId, {
        messageId,
        sentAt: i,
        queued: false,
        noReply: false,
        transcriptPath: null,
      });
      notices.rememberReturnAddress(taskId, messageId, 'orchestrator');
    }
    expect(messages.findTaskMessage(taskId, 'm_0')).toBeUndefined();
    expect(notices.returnAddress(taskId, 'm_0')).toBe('orchestrator');
  });

  it('tells review a summary conflict from any other error', () => {
    const { isSummaryConflict } = reviewDeps();
    expect(isSummaryConflict(new SummaryConflictError(null))).toBe(true);
    expect(isSummaryConflict(new Error('x'))).toBe(false);
  });

  it('a dashctl capability that needs a service runner gets the one the drawer uses', () => {
    expect(serviceDeps().runner).toBe(getServiceRunner());
    expect(getServiceRunner()).toBe(getServiceRunner());
  });

  it("keeps a project's own compact window through its other settings, out of the shared file", async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-appdeps-'));
    const read = (file: string) =>
      JSON.parse(fs.readFileSync(path.join(project, '.dash', file), 'utf-8')) as unknown;
    try {
      const { configure, sessionConfig } = projectDeps();
      await configure(project, { appendSystemPrompt: 'Use pnpm.', autoCompactWindow: 600_000 });
      expect(read('config.json')).toEqual({ session: { appendSystemPrompt: 'Use pnpm.' } });
      await configure(project, { extraArgs: '--chrome' });
      await configure(project, { appendSystemPrompt: '' });
      expect(sessionConfig(project)).toEqual({ autoCompactWindow: 600_000 });
      expect(read('config.json')).toEqual({});
      await configure(project, { autoCompactWindow: null });
      expect(read('config.local.json')).toEqual({ taskDefaults: { extraArgs: '--chrome' } });
    } finally {
      await removeDir(project);
    }
  });

  it("gives show the editor's own path rule", () => {
    expect(showDeps().resolveEditorPath).toBe(resolveEditorPath);
  });
});
