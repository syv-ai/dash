import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel, SendChannel } from '@shared/ipc/contracts';

// The small handler modules: what each makes of what crossed IPC beyond
// passing it on (a channel that only forwards is typed by its contract in
// @shared/ipc/contracts and answered by implement(), implement.test.ts), and what each refuses.
// The larger modules (app, claude, git, pty, task, project) have their own tests.

const m = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    update: {
      checkForUpdates: fn(),
      quitAndInstall: fn(),
      readPreference: fn(),
      setEnabled: fn(),
      getStatus: fn(),
    },
    claudeUpdate: { getState: fn(), restart: fn(), cancel: fn() },
    telemetry: { capture: fn(), captureException: fn(), getStatus: fn(), setEnabled: fn() },
    github: { checkGithubAvailableAfresh: fn(), searchProjectGithubIssues: fn() },
    ado: { forgetAdoCliAnswers: fn(), hasAdoCredential: fn(), searchProjectAdoWorkItems: fn() },
    connections: { getAdoAccess: fn(), saveAdoConfig: fn() },
    comments: {
      listByTask: fn(),
      upsertFromUser: fn(),
      moveWithFile: fn(),
      delete: fn(),
      prune: fn(),
    },
    db: {
      getTask: fn(),
      getProject: fn(),
    },
    claude: {
      scratchpadWatcher: { read: fn(), watch: fn(), unwatch: fn() },
      tokenStatsService: { getGlobalStats: fn() },
    },
    health: { configure: fn(), historyPoints: fn(), setLive: fn(), stopProcess: fn() },
    tabs: {
      list: fn(),
      getActive: fn(),
      add: fn(),
      close: fn(),
      setActive: fn(),
      onChange: fn(),
    },
    sendTo: fn(),
    tuiHost: { routeMessage: fn() },
  };
});

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/utils/broadcast', () => ({ sendTo: m.sendTo }));
vi.mock('@main/db', () => ({ databaseService: m.db }));
vi.mock('@main/services/appUpdate', () => ({ autoUpdateService: m.update }));
vi.mock('@main/services/claude/update', () => ({ claudeUpdateService: m.claudeUpdate }));
// The renderer's allowlist is the real one: it is the policy under test.
vi.mock('@main/services/telemetry', async (importOriginal) => ({
  telemetryService: m.telemetry,
  rendererEvent: (await importOriginal<typeof import('@main/services/telemetry')>()).rendererEvent,
}));
vi.mock('@main/services/forge', () => ({
  ...m.github,
  ...m.ado,
  connectionConfigService: m.connections,
}));
vi.mock('@main/services/comments', () => ({
  diffCommentsRepo: () => m.comments,
  DraftConflictError: class DraftConflictError extends Error {},
}));
vi.mock('@main/services/claude', () => m.claude);
vi.mock('@main/services/health', () => ({ systemHealthService: m.health }));
vi.mock('@main/services/session', () => ({ getDrawerTabs: () => m.tabs }));
vi.mock('@main/wizard', () => ({
  decideWizardStart: vi.fn(),
  wizardHost: () => m.tuiHost,
  PORTS_FEATURE_ID: 'ports',
  isPortsOnboardingRelevant: vi.fn(),
  isPortsSetupComplete: vi.fn(),
  portsOnboardingStart: vi.fn(),
}));

import { ipcMain } from 'electron';
import { IpcError } from '@main/utils/errors';
import { registerAgentIpc, scratchpadWatch } from '../agentIpc';
import { registerAutoUpdateIpc } from '../autoUpdateIpc';
import { registerAdoIpc } from '../adoIpc';
import { registerClaudeUpdateIpc } from '../claudeUpdateIpc';
import { registerDiffCommentsIpc } from '../diffCommentsIpc';
import { drawerTabsWatch, registerDrawerTabsIpc } from '../drawerTabsIpc';
import { registerGithubIpc } from '../githubIpc';
import { healthWatch, registerSystemHealthIpc } from '../systemHealthIpc';
import { registerTelemetryIpc } from '../telemetryIpc';
import { registerTokenStatsIpc } from '../tokenStatsIpc';
import { registerWizardIpc } from '../wizardIpc';
import { registerWatchTopics } from './helpers/watchTopics';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
const sender = Object.assign(new EventEmitter(), { id: 7 });

for (const register of [
  registerAgentIpc,
  registerAutoUpdateIpc,
  registerAdoIpc,
  registerClaudeUpdateIpc,
  registerDiffCommentsIpc,
  registerDrawerTabsIpc,
  registerGithubIpc,
  registerSystemHealthIpc,
  registerTelemetryIpc,
  registerTokenStatsIpc,
]) {
  register();
}
registerWizardIpc();
registerWatchTopics({
  scratchpad: scratchpadWatch,
  drawerTabs: drawerTabsWatch,
  health: healthWatch,
});
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as Listener]),
);
const listeners = new Map(vi.mocked(ipcMain.on).mock.calls.map(([ch, fn]) => [ch, fn as Listener]));

const invoke = async (channel: InvokeChannel, ...args: unknown[]) =>
  handlers.get(channel)!({ sender }, ...args);
const send = (channel: SendChannel, ...args: unknown[]) =>
  listeners.get(channel)!({ sender }, ...args);

const validation = { success: false, code: 'VALIDATION' };
const notFound = { success: false, code: 'NOT_FOUND' };
const ok = (data?: unknown) => (data === undefined ? { success: true } : { success: true, data });

beforeEach(() => {
  vi.clearAllMocks();
});

const row = { id: 'x' };

describe('what the handlers make of their arguments', () => {
  it('autoUpdate:check is a check the person asked for', async () => {
    m.update.checkForUpdates.mockResolvedValue(undefined);
    expect(await invoke('autoUpdate:check')).toEqual(ok());
    expect(m.update.checkForUpdates).toHaveBeenCalledWith({ source: 'user' });
  });

  it("autoUpdate:check and quitAndInstall answer the updater's refusal, never a rejected invoke", async () => {
    const refusal = new IpcError('Auto-update not available in this build', 'UNAVAILABLE');
    const answer = { success: false, error: refusal.message, code: 'UNAVAILABLE' };
    m.update.checkForUpdates.mockRejectedValue(refusal);
    expect(await invoke('autoUpdate:check')).toEqual(answer);
    m.update.quitAndInstall.mockImplementation(() => {
      throw refusal;
    });
    expect(await invoke('autoUpdate:quitAndInstall')).toEqual(answer);
  });

  it('diffComments:pruneForTask keeps the comments on the files that exist and says how many went', async () => {
    m.comments.prune.mockReturnValue(2);
    expect(
      await invoke('diffComments:pruneForTask', { taskId: 't1', existingFilePaths: ['a.ts'] }),
    ).toEqual(ok({ deleted: 2 }));
    expect(m.comments.prune).toHaveBeenCalledWith('t1', new Set(['a.ts']));
  });

  it('github:searchIssues searches the project it names, and answers its code', async () => {
    const project = { id: 'p1', path: '/r', gitRemote: 'https://github.com/o/r' };
    m.db.getProject.mockImplementation((id: string) => (id === project.id ? project : undefined));
    m.github.searchProjectGithubIssues.mockResolvedValue([{ id: 'x' }]);
    expect(await invoke('github:searchIssues', 'p1', 'bug')).toEqual(ok([{ id: 'x' }]));
    expect(m.github.searchProjectGithubIssues).toHaveBeenCalledWith(project, 'bug');
    m.github.searchProjectGithubIssues.mockRejectedValue(
      new IpcError('signed out', 'GH_SIGNED_OUT'),
    );
    expect(await invoke('github:searchIssues', 'p1', 'bug')).toMatchObject({
      success: false,
      code: 'GH_SIGNED_OUT',
    });
    expect(await invoke('github:searchIssues', 'p2', 'bug')).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
  });

  it('ado:checkConfigured asks az afresh only when told to', async () => {
    m.db.getProject.mockReturnValue({ id: 'p1', gitRemote: 'https://dev.azure.com/o/p/_git/r' });
    m.connections.getAdoAccess.mockReturnValue({ auth: { kind: 'az' } });
    m.ado.hasAdoCredential.mockResolvedValue(true);
    expect(await invoke('ado:checkConfigured', 'p1')).toEqual(ok(true));
    expect(m.ado.forgetAdoCliAnswers).not.toHaveBeenCalled();
    expect(m.connections.getAdoAccess).toHaveBeenCalledWith(
      'p1',
      'https://dev.azure.com/o/p/_git/r',
    );
    expect(await invoke('ado:checkConfigured', 'p1', true)).toEqual(ok(true));
    expect(m.ado.forgetAdoCliAnswers).toHaveBeenCalledOnce();
  });

  it('ado:saveConfig saves the connection for the project it names', async () => {
    const config = { organizationUrl: 'https://dev.azure.com/o', project: 'p', pat: 'x' };
    m.connections.saveAdoConfig.mockReturnValue('kept');
    expect(await invoke('ado:saveConfig', config, 'p1')).toEqual(ok('kept'));
    expect(m.connections.saveAdoConfig).toHaveBeenCalledWith(config, 'p1');
  });

  it('ado:searchWorkItems searches the project it names, and answers its code', async () => {
    const project = { id: 'p1', path: '/r', gitRemote: 'https://dev.azure.com/o/p/_git/r' };
    m.db.getProject.mockImplementation((id: string) => (id === project.id ? project : undefined));
    m.ado.searchProjectAdoWorkItems.mockResolvedValue([row]);
    expect(await invoke('ado:searchWorkItems', 'bug', 'p1')).toEqual(ok([row]));
    expect(m.ado.searchProjectAdoWorkItems).toHaveBeenCalledWith(project, 'bug');
    m.ado.searchProjectAdoWorkItems.mockRejectedValue(new IpcError('rejected', 'UNAUTHORIZED'));
    expect(await invoke('ado:searchWorkItems', 'bug', 'p1')).toMatchObject({
      success: false,
      code: 'UNAUTHORIZED',
    });
  });

  it('systemHealth:history answers the points', async () => {
    m.health.historyPoints.mockReturnValue([{ id: 'x' }]);
    expect(await invoke('systemHealth:history')).toEqual({ success: true, data: [{ id: 'x' }] });
  });

  it('systemHealth:stopProcess answers what came of it, and refuses a pid that is none', async () => {
    m.health.stopProcess.mockResolvedValue({ kind: 'already-ended' });
    const of = (pid: number) =>
      invoke('systemHealth:stopProcess', { taskId: 't1', pid, startedAt: 5 });
    expect(await of(42)).toEqual({ success: true, data: { kind: 'already-ended' } });
    expect(m.health.stopProcess).toHaveBeenCalledWith({ taskId: 't1', pid: 42, startedAt: 5 });
    m.health.stopProcess.mockClear();
    expect(await of(-1)).toMatchObject({ success: false });
    expect(m.health.stopProcess).not.toHaveBeenCalled();
  });

  it('telemetry:capture sends an event the renderer may send, with only its own properties, and drops any other', async () => {
    expect(await invoke('telemetry:capture', 'file_opened', { n: 1 })).toEqual(ok());
    expect(m.telemetry.capture).toHaveBeenCalledWith('file_opened', {});
    await invoke('telemetry:capture', 'review_comments_sent', {
      count: 2,
      body: 'Rename the token in .env',
    });
    expect(m.telemetry.capture).toHaveBeenLastCalledWith('review_comments_sent', { count: '2_3' });
    m.telemetry.capture.mockClear();
    await invoke('telemetry:capture', 'made_up');
    await invoke('telemetry:capture', 'review_comments_sent', { count: 'the comment itself' });
    expect(m.telemetry.capture).not.toHaveBeenCalled();
  });

  it('telemetry:exception reports a renderer error and drops a malformed one', async () => {
    await invoke('telemetry:exception', { source: 'window', name: 'TypeError', message: 'boom' });
    const [err, context] = m.telemetry.captureException.mock.calls[0]!;
    expect(err).toMatchObject({ name: 'TypeError', message: 'boom', stack: 'TypeError: boom' });
    expect(context).toEqual({ source: 'renderer:window' });
    expect(m.telemetry.captureException).toHaveBeenCalledOnce();
  });

  it('telemetry:exception hands a long error on whole, for telemetry to scrub before it caps', async () => {
    const text = `${'x'.repeat(20_000)} branch 'secret-plan' is gone`;
    const report = { name: text, message: text, stack: `Error: ${text}` };
    expect(await invoke('telemetry:exception', { source: 'window', ...report })).toEqual(ok());
    const { name, message, stack } = m.telemetry.captureException.mock.lastCall![0] as Error;
    expect({ name, message, stack }).toEqual(report);
  });

  it("telemetry:exception sends a failed call's code for a message that can hold git's words", async () => {
    const reported = async (code?: string, module?: string) => {
      m.telemetry.captureException.mockClear();
      const message = "fatal: invalid reference: 'secret-plan'";
      await invoke('telemetry:exception', {
        source: 'window',
        name: 'IpcFailure',
        message,
        code,
        module,
      });
      return m.telemetry.captureException.mock.calls[0]![0] as Error;
    };
    for (const code of ['UNKNOWN', 'REMOTE', 'BUSY']) {
      const err = await reported(code);
      expect(err.message).toBe(`IPC call failed (${code})`);
      expect(err.stack).not.toContain('secret-plan');
    }
    expect((await reported()).message).toBe('IPC call failed (no code)');
    expect((await reported('UNKNOWN', 'projects')).message).toBe(
      'projects: IPC call failed (UNKNOWN)',
    );
    expect((await reported('NOT_FOUND')).message).toMatch(/^fatal: invalid reference/);
  });

  it('the agent channels name a task Dash knows', async () => {
    m.db.getTask.mockReturnValue({ id: 't1' });
    m.claude.scratchpadWatcher.read.mockResolvedValue(row);
    expect(await invoke('agent:scratchpad', { taskId: 't1' })).toEqual(ok(row));
    expect(await invoke('watch:hold', { kind: 'scratchpad', taskId: 't1' })).toEqual(ok());
    expect(m.claude.scratchpadWatcher.watch).toHaveBeenCalledWith('t1');
    expect(await invoke('watch:release', { kind: 'scratchpad', taskId: 't1' })).toEqual(ok());
    expect(m.claude.scratchpadWatcher.unwatch).toHaveBeenCalledWith('t1');

    m.db.getTask.mockReturnValue(undefined);
    expect(await invoke('agent:scratchpad', { taskId: 'nope' })).toMatchObject(notFound);
    expect(await invoke('watch:hold', { kind: 'scratchpad', taskId: 'nope' })).toMatchObject(
      notFound,
    );
  });

  it("a deleted task's scratchpad watch still closes", async () => {
    m.db.getTask.mockReturnValue({ id: 't8' });
    await invoke('watch:hold', { kind: 'scratchpad', taskId: 't8' });
    m.db.getTask.mockReturnValue(undefined);
    expect(await invoke('watch:release', { kind: 'scratchpad', taskId: 't8' })).toEqual(ok());
    expect(m.claude.scratchpadWatcher.unwatch.mock.calls).toEqual([['t8']]);
  });

  it('a hold of a kind main does not know answers VALIDATION and starts nothing', async () => {
    m.db.getTask.mockReturnValue({ id: 't1' });
    expect(await invoke('watch:hold', { kind: 'nope', taskId: 't1' })).toMatchObject(validation);
    expect(m.claude.scratchpadWatcher.watch).not.toHaveBeenCalled();
    expect(m.tabs.onChange).not.toHaveBeenCalled();
    expect(m.health.setLive).not.toHaveBeenCalled();
  });

  it('scratchpad watch is held once per page and released when the page reloads', async () => {
    m.db.getTask.mockReturnValue({ id: 't9' });
    const page = Object.assign(new EventEmitter(), { id: 8 });
    const hold = () =>
      handlers.get('watch:hold')!({ sender: page }, { kind: 'scratchpad', taskId: 't9' });
    await hold();
    await hold();
    expect(m.claude.scratchpadWatcher.watch.mock.calls).toEqual([['t9']]);
    page.emit('did-navigate');
    expect(m.claude.scratchpadWatcher.unwatch.mock.calls).toEqual([['t9']]);
  });

  it("a drawerTabs hold sends the task's changes once per window, until released", async () => {
    const unsubscribe = vi.fn();
    m.tabs.onChange.mockReturnValue(unsubscribe);
    const feed = { kind: 'drawerTabs', taskId: 't1' };
    expect(await invoke('watch:hold', feed)).toEqual(ok());
    expect(await invoke('watch:hold', feed)).toEqual(ok());
    expect(m.tabs.onChange).toHaveBeenCalledOnce();

    const onChange = m.tabs.onChange.mock.calls[0]![1] as (taskId: string) => void;
    onChange('t1');
    expect(m.sendTo).toHaveBeenCalledWith(sender, 'drawerTabs:changed', { taskId: 't1' });

    expect(await invoke('watch:release', feed)).toEqual(ok());
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("each window holds its own drawerTabs feed, and a reload ends the old page's", async () => {
    const unsubscribe = vi.fn();
    m.tabs.onChange.mockReturnValue(unsubscribe);
    const page = Object.assign(new EventEmitter(), { id: 10 });
    const other = Object.assign(new EventEmitter(), { id: 11 });
    const hold = (from: EventEmitter) =>
      handlers.get('watch:hold')!({ sender: from }, { kind: 'drawerTabs', taskId: 't2' });
    await hold(page);
    await hold(other);
    expect(m.tabs.onChange).toHaveBeenCalledTimes(2);
    const toOther = m.tabs.onChange.mock.calls[1]![1] as (taskId: string) => void;
    toOther('t2');
    expect(m.sendTo).toHaveBeenCalledWith(other, 'drawerTabs:changed', { taskId: 't2' });
    page.emit('did-navigate');
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('wizard:message routes a ports message to its wizard and drops anything else', () => {
    const msg = { type: 'choice', screen: 'done', value: 'restart' };
    send('wizard:message', { featureId: 'ports', taskId: 't1', msg });
    expect(m.tuiHost.routeMessage).toHaveBeenCalledWith('ports', 't1', msg);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    send('wizard:message', { featureId: 'ports', taskId: 't1', msg: { type: 'choice' } });
    send('wizard:message', { featureId: 'ports', msg });
    expect(m.tuiHost.routeMessage).toHaveBeenCalledOnce();
  });

  it('a health hold turns live mode on, and its release off', async () => {
    expect(await invoke('watch:hold', { kind: 'health' })).toEqual(ok());
    expect(m.health.setLive).toHaveBeenCalledWith(true);
    expect(await invoke('watch:release', { kind: 'health' })).toEqual(ok());
    expect(m.health.setLive).toHaveBeenLastCalledWith(false);
  });

  it('health live mode is held per page: a second open starts nothing, a reload ends it', async () => {
    const page = Object.assign(new EventEmitter(), { id: 9 });
    const hold = () => handlers.get('watch:hold')!({ sender: page }, { kind: 'health' });
    await hold();
    await hold();
    expect(m.health.setLive.mock.calls).toEqual([[true]]);
    page.emit('did-navigate');
    expect(m.health.setLive.mock.calls).toEqual([[true], [false]]);
    await hold();
    page.emit('render-process-gone');
    expect(m.health.setLive.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});

describe('validation', () => {
  const malformed: Array<[InvokeChannel, unknown[]]> = [
    ['claudeUpdate:restart', ['later']],
    ['github:searchIssues', ['/r']],
    ['diffComments:list', [{}]],
    ['diffComments:upsert', [{}]],
    ['diffComments:delete', [{}]],
    [
      'diffComments:move',
      [{ moves: [{ id: 'c1', from: { startLine: 0, endLine: 1 }, to: null }] }],
    ],
    ['diffComments:pruneForTask', [{ taskId: 't1' }]],
    ['ado:checkConfigured', [{ projectId: 'p1' }]],
    [
      'ado:saveConfig',
      [{ organizationUrl: 'http://dev.azure.com/o', project: 'p', pat: 'x' }, 'p1'],
    ],
    ['ado:searchWorkItems', ['bug']],
    ['watch:release', [{ kind: 'scratchpad', taskId: '' }]],
    ['autoUpdate:setEnabled', ['yes']],
    ['telemetry:setEnabled', [1]],
    ['telemetry:capture', [1]],
    ['drawerTabs:list', [1]],
    ['drawerTabs:getActive', [null]],
    ['drawerTabs:add', ['t1', { kind: 'nope' }]],
    ['drawerTabs:close', [1]],
    ['drawerTabs:setActive', ['t1', 2]],
    ['watch:hold', [{ kind: 'drawerTabs' }]],
    ['watch:release', [{}]],
    ['wizard:completed', [{ featureId: 'ports', cwd: 1 }]],
  ];

  it.each(malformed)('%s answers a malformed argument with VALIDATION', async (channel, args) => {
    expect(await invoke(channel, ...args)).toMatchObject(validation);
  });

  it('telemetry:exception answers a malformed report with VALIDATION and reports nothing', async () => {
    expect(await invoke('telemetry:exception', { source: 'elsewhere' })).toMatchObject(validation);
    expect(m.telemetry.captureException).not.toHaveBeenCalled();
  });
});
