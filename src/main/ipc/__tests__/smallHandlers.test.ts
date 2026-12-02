import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel, SendChannel } from '@shared/ipc';

// The small handler modules: what each makes of what crossed the wire beyond
// passing it on (a channel that only forwards is typed by its contract in
// @shared/ipc and answered by handle(), handle.test.ts), and what each refuses.
// The larger modules (app, git, pty, task, projectSource) have their own tests.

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
    github: { checkAvailableAfresh: fn(), searchIssues: fn() },
    ado: { forgetCliAnswers: fn(), hasCredential: fn(), searchWorkItems: fn() },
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
      getProjects: fn(),
      saveProject: fn(),
      setProjectArchived: fn(),
      getTasks: fn(),
      reorderTasks: fn(),
    },
    claude: {
      readTaskScratchpad: fn(),
      watchTaskScratchpad: fn(),
      unwatchTaskScratchpad: fn(),
      listSlashCommands: fn(),
      listAgents: fn(),
      tokenStatsService: { getProjectStats: fn(), getGlobalStats: fn() },
    },
    health: { configure: fn(), historyPoints: fn(), setLive: fn() },
    tabs: {
      list: fn(),
      getActive: fn(),
      add: fn(),
      close: fn(),
      setActive: fn(),
      onChange: fn(),
    },
    tasks: { deleteProject: fn(), archiveProject: fn(), restoreProject: fn() },
    sendTo: fn(),
    tuiHost: { routeMessage: fn() },
  };
});

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/utils/broadcast', () => ({ sendTo: m.sendTo }));
vi.mock('@main/db', () => ({ DatabaseService: m.db }));
vi.mock('@main/services/appUpdate', () => ({ AutoUpdateService: m.update }));
vi.mock('@main/services/claude/update', () => ({ claudeUpdateService: m.claudeUpdate }));
vi.mock('@main/services/telemetry', () => ({ TelemetryService: m.telemetry }));
vi.mock('@main/services/forge', () => ({
  GithubService: m.github,
  AzureDevOpsService: m.ado,
  ConnectionConfigService: m.connections,
}));
vi.mock('@main/services/comments', () => ({
  diffCommentsRepo: () => m.comments,
  DraftConflictError: class DraftConflictError extends Error {},
}));
vi.mock('@main/services/claude', () => m.claude);
vi.mock('@main/services/health', () => ({ systemHealthService: m.health }));
vi.mock('@main/services/session', () => ({ getDrawerTabs: () => m.tabs }));
vi.mock('@main/services/tasks', () => ({ TaskService: m.tasks }));
vi.mock('@main/wizard', () => ({
  decideWizardStart: vi.fn(),
  wizardHost: () => m.tuiHost,
  getWizard: vi.fn(),
}));

import { ipcMain } from 'electron';
import { IpcError } from '@main/utils/errors';
import { registerAgentIpc, scratchpadWatch } from '../agentIpc';
import { registerAutoUpdateIpc } from '../autoUpdateIpc';
import { registerAzureDevOpsIpc } from '../azureDevOpsIpc';
import { registerClaudeUpdateIpc } from '../claudeUpdateIpc';
import { registerDbIpc } from '../dbIpc';
import { registerDiffCommentsIpc } from '../diffCommentsIpc';
import { drawerTabsWatch, registerDrawerTabsIpc } from '../drawerTabsIpc';
import { registerGithubIpc } from '../githubIpc';
import { registerSlashCommandIpc } from '../slashCommandIpc';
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
  registerAzureDevOpsIpc,
  registerClaudeUpdateIpc,
  registerDbIpc,
  registerDiffCommentsIpc,
  registerDrawerTabsIpc,
  registerGithubIpc,
  registerSlashCommandIpc,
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

describe('what the handlers make of the wire', () => {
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

  it('db:archiveProject and db:restoreProject hand the project to TaskService', async () => {
    m.tasks.archiveProject.mockResolvedValue(undefined);
    expect(await invoke('db:archiveProject', 'p1')).toEqual(ok());
    expect(m.tasks.archiveProject).toHaveBeenCalledWith('p1');
    expect(await invoke('db:restoreProject', 'p1')).toEqual(ok());
    expect(m.tasks.restoreProject).toHaveBeenCalledWith('p1');
  });

  it('diffComments:pruneForTask keeps the comments on the files that exist and says how many went', async () => {
    m.comments.prune.mockReturnValue(2);
    expect(
      await invoke('diffComments:pruneForTask', { taskId: 't1', existingFilePaths: ['a.ts'] }),
    ).toEqual(ok({ deleted: 2 }));
    expect(m.comments.prune).toHaveBeenCalledWith('t1', new Set(['a.ts']));
  });

  it('github:search-issues searches the checkout it names', async () => {
    m.github.searchIssues.mockReturnValue([{ id: 'x' }]);
    expect(await invoke('github:search-issues', '/r', 'bug')).toEqual(ok([{ id: 'x' }]));
    expect(m.github.searchIssues).toHaveBeenCalledWith('/r', 'bug');
  });

  it('ado:check-configured asks az afresh only when told to', async () => {
    m.db.getProjects.mockReturnValue([{ id: 'p1', gitRemote: 'https://dev.azure.com/o/p/_git/r' }]);
    m.connections.getAdoAccess.mockReturnValue({ auth: { kind: 'az' } });
    m.ado.hasCredential.mockResolvedValue(true);
    expect(await invoke('ado:check-configured', 'p1')).toEqual(ok(true));
    expect(m.ado.forgetCliAnswers).not.toHaveBeenCalled();
    expect(m.connections.getAdoAccess).toHaveBeenCalledWith(
      'p1',
      'https://dev.azure.com/o/p/_git/r',
    );
    expect(await invoke('ado:check-configured', 'p1', true)).toEqual(ok(true));
    expect(m.ado.forgetCliAnswers).toHaveBeenCalledOnce();
  });

  it('ado:save-config saves the connection for the project it names', async () => {
    const config = { organizationUrl: 'https://dev.azure.com/o', project: 'p', pat: 'x' };
    m.connections.saveAdoConfig.mockReturnValue('kept');
    expect(await invoke('ado:save-config', config, 'p1')).toEqual(ok('kept'));
    expect(m.connections.saveAdoConfig).toHaveBeenCalledWith(config, 'p1');
  });

  it("ado:search-work-items searches with the project's access, and refuses one with none", async () => {
    m.db.getProjects.mockReturnValue([]);
    const access = { auth: { kind: 'pat' } };
    m.connections.getAdoAccess.mockReturnValue(access);
    m.ado.searchWorkItems.mockResolvedValue([row]);
    expect(await invoke('ado:search-work-items', 'bug', 'p1')).toEqual(ok([row]));
    expect(m.ado.searchWorkItems).toHaveBeenCalledWith(access, 'bug');
    m.connections.getAdoAccess.mockReturnValue(null);
    expect(await invoke('ado:search-work-items', 'bug', 'p1')).toMatchObject({
      success: false,
      code: 'UNAVAILABLE',
    });
  });

  it('db:reorderTasks reorders the project it names', async () => {
    expect(await invoke('db:reorderTasks', 'p1', ['t2', 't1'])).toEqual(ok());
    expect(m.db.reorderTasks).toHaveBeenCalledWith('p1', ['t2', 't1']);
  });

  it('systemHealth:history answers the points', async () => {
    m.health.historyPoints.mockReturnValue([{ id: 'x' }]);
    expect(await invoke('systemHealth:history')).toEqual({ success: true, data: [{ id: 'x' }] });
  });

  it('db:saveProject counts a project without an id as added', async () => {
    await invoke('db:saveProject', { name: 'n', path: '/p' });
    expect(m.telemetry.capture).toHaveBeenCalledWith('project_added', { source: 'ui' });
  });

  it('telemetry:capture sends an event the renderer may send, with its properties, and drops any other', async () => {
    expect(await invoke('telemetry:capture', 'file_opened', { n: 1 })).toEqual(ok());
    expect(m.telemetry.capture).toHaveBeenCalledWith('file_opened', { n: 1 });
    m.telemetry.capture.mockClear();
    await invoke('telemetry:capture', 'made_up');
    expect(m.telemetry.capture).not.toHaveBeenCalled();
  });

  it('telemetry:exception reports a renderer error and drops a malformed one', async () => {
    await invoke('telemetry:exception', { source: 'window', name: 'TypeError', message: 'boom' });
    const [err, context] = m.telemetry.captureException.mock.calls[0]!;
    expect(err).toMatchObject({ name: 'TypeError', message: 'boom', stack: 'TypeError: boom' });
    expect(context).toEqual({ source: 'renderer:window' });
    expect(m.telemetry.captureException).toHaveBeenCalledOnce();
  });

  it('the agent channels name a task Dash knows', async () => {
    m.db.getTask.mockReturnValue({ id: 't1' });
    m.claude.readTaskScratchpad.mockResolvedValue(row);
    expect(await invoke('agent:scratchpad', { taskId: 't1' })).toEqual(ok(row));
    expect(await invoke('watch:hold', { kind: 'scratchpad', taskId: 't1' })).toEqual(ok());
    expect(m.claude.watchTaskScratchpad).toHaveBeenCalledWith('t1');
    expect(await invoke('watch:release', { kind: 'scratchpad', taskId: 't1' })).toEqual(ok());
    expect(m.claude.unwatchTaskScratchpad).toHaveBeenCalledWith('t1');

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
    expect(m.claude.unwatchTaskScratchpad.mock.calls).toEqual([['t8']]);
  });

  it('a hold of a kind main does not know answers VALIDATION and starts nothing', async () => {
    m.db.getTask.mockReturnValue({ id: 't1' });
    expect(await invoke('watch:hold', { kind: 'nope', taskId: 't1' })).toMatchObject(validation);
    expect(m.claude.watchTaskScratchpad).not.toHaveBeenCalled();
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
    expect(m.claude.watchTaskScratchpad.mock.calls).toEqual([['t9']]);
    page.emit('did-navigate');
    expect(m.claude.unwatchTaskScratchpad.mock.calls).toEqual([['t9']]);
  });

  it('slashCommands:list and agents:list answer only for a Dash project', async () => {
    m.db.getProjects.mockReturnValue([{ path: '/p' }]);
    m.claude.listSlashCommands.mockResolvedValue([row]);
    m.claude.listAgents.mockResolvedValue([row]);
    expect(await invoke('slashCommands:list', { projectPath: '/p' })).toEqual(ok([row]));
    expect(
      await invoke('agents:list', { projectPath: '/p', extraArgs: '--plugin-dir /x' }),
    ).toEqual(ok([row]));
    expect(m.claude.listAgents).toHaveBeenCalledWith('/p', ['/x']);
    expect(await invoke('slashCommands:list', { projectPath: '/other' })).toMatchObject(notFound);
    expect(await invoke('agents:list', { projectPath: '/other' })).toMatchObject(notFound);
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
    expect(m.sendTo).toHaveBeenCalledWith(sender, 'drawerTabs:changed', 't1');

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
    expect(m.sendTo).toHaveBeenCalledWith(other, 'drawerTabs:changed', 't2');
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
    ['github:search-issues', ['/r']],
    ['diffComments:list', [{}]],
    ['diffComments:upsert', [{}]],
    ['diffComments:delete', [{}]],
    [
      'diffComments:move',
      [{ moves: [{ id: 'c1', from: { startLine: 0, endLine: 1 }, to: null }] }],
    ],
    ['diffComments:pruneForTask', [{ taskId: 't1' }]],
    ['db:saveProject', [{ name: 'n' }]],
    ['db:deleteProject', [1, {}]],
    ['db:archiveProject', [1]],
    ['db:restoreProject', [1]],
    ['db:getTasks', [1]],
    ['db:reorderTasks', ['p1']],
    ['ado:check-configured', [{ projectId: 'p1' }]],
    [
      'ado:save-config',
      [{ organizationUrl: 'http://dev.azure.com/o', project: 'p', pat: 'x' }, 'p1'],
    ],
    ['ado:search-work-items', ['bug']],
    ['tokenStats:getProject', [1]],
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
