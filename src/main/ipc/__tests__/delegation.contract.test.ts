import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvokeChannel, SendChannel } from '@shared/ipc';

// The handler modules that only validate and delegate, pinned through the
// typed contract: each channel calls its service with what crossed the wire
// and answers what the service gave. The larger modules (app, git, pty, task,
// projectSource) have their own contract tests beside this one.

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
    migration: { plan: fn(), migrateProject: fn() },
    telemetry: { capture: fn(), captureException: fn(), getStatus: fn(), setEnabled: fn() },
    github: { isAvailable: fn(), searchIssues: fn() },
    comments: { listByTask: fn(), upsertFromUser: fn(), delete: fn(), prune: fn() },
    db: {
      getTask: fn(),
      getProjects: fn(),
      saveProject: fn(),
      setProjectArchived: fn(),
      getTasks: fn(),
      saveTask: fn(),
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
      bulkUpsert: fn(),
      onChange: fn(),
    },
    stopTaskSession: fn(),
    deleteProject: fn(),
    sendTo: fn(),
    tuiHost: { routeMessage: fn() },
  };
});

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/utils/broadcast', () => ({ sendTo: m.sendTo }));
vi.mock('@main/db', () => ({ DatabaseService: m.db }));
vi.mock('@main/services/appUpdate', () => ({ AutoUpdateService: m.update }));
vi.mock('@main/services/claude/update', () => ({ claudeUpdateService: m.claudeUpdate }));
vi.mock('@main/services/worktree', () => ({ worktreeMigrationService: m.migration }));
vi.mock('@main/services/telemetry', () => ({ TelemetryService: m.telemetry }));
vi.mock('@main/services/forge', () => ({ GithubService: m.github }));
vi.mock('@main/services/comments', () => ({
  diffCommentsRepo: () => m.comments,
  DraftConflictError: class DraftConflictError extends Error {},
}));
vi.mock('@main/services/claude', () => m.claude);
vi.mock('@main/services/health', () => ({ systemHealthService: m.health }));
vi.mock('@main/services/session', () => ({
  stopTaskSession: m.stopTaskSession,
  initDrawerTabsService: () => m.tabs,
}));
vi.mock('@main/services/tasks', () => ({ TaskService: { deleteProject: m.deleteProject } }));
vi.mock('@main/wizard', () => ({
  decideWizardStart: vi.fn(),
  getTuiHost: () => m.tuiHost,
  getWizard: vi.fn(),
}));

import { ipcMain } from 'electron';
import { registerAgentIpc } from '../agentIpc';
import { registerAutoUpdateIpc } from '../autoUpdateIpc';
import { registerClaudeUpdateIpc } from '../claudeUpdateIpc';
import { registerDbIpc } from '../dbIpc';
import { registerDiffCommentsIpc } from '../diffCommentsIpc';
import { registerDrawerTabsIpc } from '../drawerTabsIpc';
import { registerGithubIpc } from '../githubIpc';
import { registerSlashCommandIpc } from '../slashCommandIpc';
import { registerSystemHealthIpc } from '../systemHealthIpc';
import { registerTelemetryIpc } from '../telemetryIpc';
import { registerTokenStatsIpc } from '../tokenStatsIpc';
import { registerWorktreeIpc } from '../worktreeIpc';
import { registerWizardIpc } from '../wizardIpc';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
const sender = Object.assign(new EventEmitter(), { id: 7 });

for (const register of [
  registerAgentIpc,
  registerAutoUpdateIpc,
  registerClaudeUpdateIpc,
  registerDbIpc,
  registerDiffCommentsIpc,
  registerDrawerTabsIpc,
  registerGithubIpc,
  registerSlashCommandIpc,
  registerSystemHealthIpc,
  registerTelemetryIpc,
  registerTokenStatsIpc,
  registerWorktreeIpc,
]) {
  register();
}
registerWizardIpc({ getMainWindow: () => null });
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as Listener]),
);
const listeners = new Map(vi.mocked(ipcMain.on).mock.calls.map(([ch, fn]) => [ch, fn as Listener]));

const invoke = async (channel: InvokeChannel, ...args: unknown[]) =>
  handlers.get(channel)!({ sender }, ...args);
const send = (channel: SendChannel, ...args: unknown[]) =>
  listeners.get(channel)!({ sender }, ...args);

const validation = { success: false, code: 'VALIDATION' };
const ok = (data?: unknown) => (data === undefined ? { success: true } : { success: true, data });

beforeEach(() => {
  vi.clearAllMocks();
});

interface Case {
  channel: InvokeChannel;
  args: unknown[];
  /** The service function the channel delegates to, and what it returns. */
  service: ReturnType<typeof vi.fn>;
  returns?: unknown;
  calledWith: unknown[];
  answers: unknown;
}

const row = { id: 'x' };
const cases: Case[] = [
  // autoUpdate: the service's answer is the channel's answer.
  {
    channel: 'autoUpdate:check',
    args: [],
    service: m.update.checkForUpdates,
    returns: ok(),
    calledWith: [{ source: 'user' }],
    answers: ok(),
  },
  {
    channel: 'autoUpdate:quitAndInstall',
    args: [],
    service: m.update.quitAndInstall,
    returns: ok(),
    calledWith: [],
    answers: ok(),
  },
  {
    channel: 'autoUpdate:getEnabled',
    args: [],
    service: m.update.readPreference,
    returns: true,
    calledWith: [],
    answers: ok(true),
  },
  {
    channel: 'autoUpdate:setEnabled',
    args: [false],
    service: m.update.setEnabled,
    returns: ok(),
    calledWith: [false],
    answers: ok(),
  },
  {
    channel: 'autoUpdate:getStatus',
    args: [],
    service: m.update.getStatus,
    returns: ok(row),
    calledWith: [],
    answers: ok(row),
  },

  {
    channel: 'claudeUpdate:getState',
    args: [],
    service: m.claudeUpdate.getState,
    returns: row,
    calledWith: [],
    answers: ok(row),
  },
  {
    channel: 'claudeUpdate:restart',
    args: ['whenDone'],
    service: m.claudeUpdate.restart,
    calledWith: ['whenDone'],
    answers: ok(),
  },
  {
    channel: 'claudeUpdate:cancel',
    args: [],
    service: m.claudeUpdate.cancel,
    calledWith: [],
    answers: ok(),
  },

  {
    channel: 'worktree:migrationPlan',
    args: [],
    service: m.migration.plan,
    returns: [row],
    calledWith: [],
    answers: ok([row]),
  },
  {
    channel: 'worktree:migrate',
    args: [{ projectId: 'p1' }],
    service: m.migration.migrateProject,
    returns: { moved: [], removed: [], failed: [] },
    calledWith: ['p1', { removeStale: false }],
    answers: ok({ moved: [], removed: [], failed: [] }),
  },

  {
    channel: 'github:check-available',
    args: [],
    service: m.github.isAvailable,
    returns: true,
    calledWith: [],
    answers: ok(true),
  },
  {
    channel: 'github:search-issues',
    args: [{ cwd: '/r', query: 'bug' }],
    service: m.github.searchIssues,
    returns: [row],
    calledWith: ['/r', 'bug'],
    answers: ok([row]),
  },

  {
    channel: 'telemetry:capture',
    args: [{ event: 'file_opened', properties: { n: 1 } }],
    service: m.telemetry.capture,
    calledWith: ['file_opened', { n: 1 }],
    answers: ok(),
  },
  {
    channel: 'telemetry:getStatus',
    args: [],
    service: m.telemetry.getStatus,
    returns: row,
    calledWith: [],
    answers: ok(row),
  },
  {
    channel: 'telemetry:setEnabled',
    args: [true],
    service: m.telemetry.setEnabled,
    calledWith: [true],
    answers: ok(null),
  },

  {
    channel: 'diffComments:list',
    args: [{ taskId: 't1' }],
    service: m.comments.listByTask,
    returns: [row],
    calledWith: ['t1'],
    answers: ok([row]),
  },
  {
    channel: 'diffComments:delete',
    args: [{ id: 'c1' }],
    service: m.comments.delete,
    calledWith: ['c1'],
    answers: ok(),
  },
  {
    channel: 'diffComments:pruneForTask',
    args: [{ taskId: 't1', existingFilePaths: ['a.ts'] }],
    service: m.comments.prune,
    returns: 2,
    calledWith: ['t1', new Set(['a.ts'])],
    answers: ok({ deleted: 2 }),
  },

  {
    channel: 'db:getProjects',
    args: [],
    service: m.db.getProjects,
    returns: [row],
    calledWith: [],
    answers: ok([row]),
  },
  {
    channel: 'db:saveProject',
    args: [{ id: 'p1', name: 'n', path: '/p' }],
    service: m.db.saveProject,
    returns: row,
    calledWith: [{ id: 'p1', name: 'n', path: '/p' }],
    answers: ok(row),
  },
  {
    channel: 'db:deleteProject',
    args: ['p1', {}],
    service: m.deleteProject,
    calledWith: ['p1', {}],
    answers: ok(),
  },
  {
    channel: 'db:restoreProject',
    args: ['p1'],
    service: m.db.setProjectArchived,
    calledWith: ['p1', false],
    answers: ok(),
  },
  {
    channel: 'db:getTasks',
    args: ['p1'],
    service: m.db.getTasks,
    returns: [row],
    calledWith: ['p1'],
    answers: ok([row]),
  },
  {
    channel: 'db:reorderTasks',
    args: [{ projectId: 'p1', orderedTaskIds: ['a', 'b'] }],
    service: m.db.reorderTasks,
    calledWith: ['p1', ['a', 'b']],
    answers: ok(),
  },

  {
    channel: 'tokenStats:getProject',
    args: ['p1'],
    service: m.claude.tokenStatsService.getProjectStats,
    returns: row,
    calledWith: ['p1'],
    answers: ok(row),
  },
  {
    channel: 'tokenStats:getGlobal',
    args: [],
    service: m.claude.tokenStatsService.getGlobalStats,
    returns: row,
    calledWith: [],
    answers: ok(row),
  },

  {
    channel: 'drawerTabs:list',
    args: ['t1'],
    service: m.tabs.list,
    returns: [row],
    calledWith: ['t1'],
    answers: ok([row]),
  },
  {
    channel: 'drawerTabs:getActive',
    args: ['t1'],
    service: m.tabs.getActive,
    returns: 'tab1',
    calledWith: ['t1'],
    answers: ok('tab1'),
  },
  {
    channel: 'drawerTabs:add',
    args: ['t1', { kind: 'shell' }],
    service: m.tabs.add,
    returns: row,
    calledWith: ['t1', { kind: 'shell' }],
    answers: ok(row),
  },
  {
    channel: 'drawerTabs:close',
    args: ['tab1'],
    service: m.tabs.close,
    calledWith: ['tab1'],
    answers: ok(),
  },
  {
    channel: 'drawerTabs:setActive',
    args: ['t1', 'tab1'],
    service: m.tabs.setActive,
    calledWith: ['t1', 'tab1'],
    answers: ok(),
  },
  {
    channel: 'drawerTabs:bulkUpsert',
    args: [[]],
    service: m.tabs.bulkUpsert,
    calledWith: [[]],
    answers: ok(),
  },

  {
    channel: 'systemHealth:history',
    args: [],
    service: m.health.historyPoints,
    returns: [row],
    calledWith: [],
    answers: [row],
  },
];

describe('delegation', () => {
  it.each(cases)('$channel delegates to its service', async (c) => {
    c.service.mockReturnValue(c.returns);
    expect(await invoke(c.channel, ...c.args)).toEqual(c.answers);
    expect(c.service).toHaveBeenCalledWith(...c.calledWith);
  });

  it('db:saveProject counts a project without an id as added', async () => {
    await invoke('db:saveProject', { name: 'n', path: '/p' });
    expect(m.telemetry.capture).toHaveBeenCalledWith('project_added', { source: 'ui' });
  });

  it('db:saveTask updates an existing task and refuses one without an id', async () => {
    const task = { id: 't1', projectId: 'p1', name: 'n', branch: 'b', path: '/t' };
    m.db.saveTask.mockReturnValue(row);
    expect(await invoke('db:saveTask', task)).toEqual(ok(row));
    expect(await invoke('db:saveTask', { ...task, id: undefined })).toMatchObject({
      success: false,
      error: expect.stringContaining('task:create'),
    });
    expect(m.db.saveTask).toHaveBeenCalledOnce();
  });

  it('db:archiveProject stops the live sessions, then archives', async () => {
    m.db.getTasks.mockReturnValue([
      { id: 'live', name: 'a', jobId: 'j1' },
      { id: 'asleep', name: 'b' },
      { id: 'gone', name: 'c', jobId: 'j2', archivedAt: '2026-01-01' },
    ]);
    m.stopTaskSession.mockResolvedValue(undefined);
    expect(await invoke('db:archiveProject', 'p1')).toEqual(ok());
    expect(m.stopTaskSession.mock.calls).toEqual([['live', 'project_archived']]);
    expect(m.db.setProjectArchived).toHaveBeenCalledWith('p1', true);
  });

  it('telemetry:capture drops an event the renderer may not send', async () => {
    await invoke('telemetry:capture', { event: 'made_up' });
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
    expect(await invoke('agent:watchScratchpad', { taskId: 't1' })).toEqual(ok(null));
    expect(m.claude.watchTaskScratchpad).toHaveBeenCalledWith('t1');
    expect(await invoke('agent:unwatchScratchpad', { taskId: 't1' })).toEqual(ok(null));
    expect(m.claude.unwatchTaskScratchpad).toHaveBeenCalledWith('t1');

    m.db.getTask.mockReturnValue(undefined);
    expect(await invoke('agent:scratchpad', { taskId: 'nope' })).toMatchObject(validation);
    expect(await invoke('agent:watchScratchpad', { taskId: 'nope' })).toMatchObject(validation);
  });

  it('scratchpad watch is held once per page and released when the page reloads', async () => {
    m.db.getTask.mockReturnValue({ id: 't9' });
    const page = Object.assign(new EventEmitter(), { id: 8 });
    const from = (channel: InvokeChannel) =>
      handlers.get(channel)!({ sender: page }, { taskId: 't9' });
    await from('agent:watchScratchpad');
    await from('agent:watchScratchpad');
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
    expect(await invoke('slashCommands:list', { projectPath: '/other' })).toMatchObject(validation);
    expect(await invoke('agents:list', { projectPath: '/other' })).toMatchObject(validation);
  });

  it('drawerTabs:subscribe sends the task its changes once per window, until unsubscribed', async () => {
    const unsubscribe = vi.fn();
    m.tabs.onChange.mockReturnValue(unsubscribe);
    expect(await invoke('drawerTabs:subscribe', 't1')).toEqual(ok());
    expect(await invoke('drawerTabs:subscribe', 't1')).toEqual(ok());
    expect(m.tabs.onChange).toHaveBeenCalledOnce();

    const onChange = m.tabs.onChange.mock.calls[0]![1] as (taskId: string) => void;
    onChange('t1');
    expect(m.sendTo).toHaveBeenCalledWith(sender, 'drawerTabs:changed', 't1');

    expect(await invoke('drawerTabs:unsubscribe', 't1')).toEqual(ok());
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

  it('the systemHealth sends reach the service only when well formed', () => {
    const config = { alerts: true, indicator: false, thresholdGb: 8 };
    send('systemHealth:configure', config);
    expect(m.health.configure).toHaveBeenCalledWith(config);
    send('systemHealth:live', true);
    expect(m.health.setLive).toHaveBeenCalledWith(true);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    send('systemHealth:configure', { alerts: 'yes' });
    send('systemHealth:live', 'yes');
    expect(m.health.configure).toHaveBeenCalledOnce();
    expect(m.health.setLive).toHaveBeenCalledOnce();
    send('systemHealth:live', false);
    expect(m.health.setLive).toHaveBeenLastCalledWith(false);
  });

  it('health live mode is held per page: a second open starts nothing, a reload ends it', () => {
    const page = Object.assign(new EventEmitter(), { id: 9 });
    const from = (live: boolean) => listeners.get('systemHealth:live')!({ sender: page }, live);
    from(true);
    from(true);
    expect(m.health.setLive.mock.calls).toEqual([[true]]);
    page.emit('did-navigate');
    expect(m.health.setLive.mock.calls).toEqual([[true], [false]]);
    from(true);
    page.emit('render-process-gone');
    expect(m.health.setLive.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});

describe('validation', () => {
  const malformed: Array<[InvokeChannel, unknown[]]> = [
    ['claudeUpdate:restart', ['later']],
    ['worktree:migrate', [{ projectId: 1 }]],
    ['github:search-issues', [{ cwd: '/r' }]],
    ['diffComments:list', [{}]],
    ['diffComments:upsert', [{}]],
    ['diffComments:delete', [{}]],
    ['diffComments:pruneForTask', [{ taskId: 't1' }]],
    ['db:saveProject', [{ name: 'n' }]],
    ['db:deleteProject', [1, {}]],
    ['db:archiveProject', [1]],
    ['db:restoreProject', [1]],
    ['db:getTasks', [1]],
    ['db:saveTask', [{ id: 't1' }]],
    ['db:reorderTasks', [{ projectId: 'p1' }]],
    ['tokenStats:getProject', [1]],
    ['agent:unwatchScratchpad', [{ taskId: '' }]],
    // These six threw (a rejected invoke) until handle parsed their arguments.
    ['autoUpdate:setEnabled', ['yes']],
    ['telemetry:setEnabled', [1]],
    ['telemetry:capture', [{ event: 1 }]],
    ['drawerTabs:list', [1]],
    ['drawerTabs:getActive', [null]],
    ['drawerTabs:add', ['t1', { kind: 'nope' }]],
    ['drawerTabs:close', [1]],
    ['drawerTabs:setActive', ['t1', 2]],
    ['drawerTabs:bulkUpsert', [[{ taskId: 't1' }]]],
    ['drawerTabs:subscribe', [undefined]],
    ['drawerTabs:unsubscribe', [{}]],
    ['wizard:active', [{ featureId: 'ports' }]],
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
