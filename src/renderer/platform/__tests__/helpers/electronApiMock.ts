import { vi } from 'vitest';
import { createMemoryStorage, type StorageLike } from '../../storage';
import type { ElectronAPI } from '../../ipc';
import type { MainEvents, SnapshotEvent } from '@shared/ipc';
import { mainSettingDefaults } from '@shared/mainSettings';
import type { InvokeChannel, SendChannel } from '@shared/ipc/contracts';

/** What main holds before anything happened, per snapshot event: a dev build's updater, no probe yet. */
const EMPTY_SNAPSHOTS: { [K in SnapshotEvent]: MainEvents[K] } = {
  'pty:activity': {},
  'pty:statusLine': {},
  'claude:billing': {},
  'usage:limit': {},
  'usage:rateLimits': {},
  'session:list': [],
  'autoUpdate:status': {
    state: 'idle',
    newest: null,
    installable: null,
    failed: null,
    staging: false,
    percent: null,
    lastCheckAt: null,
    checkStartedAt: null,
    lastError: null,
    initialized: false,
  },
  'claudeUpdate:state': { installedVersion: null, outdated: [], restart: { phase: 'none' } },
  'settings:values': mainSettingDefaults(false),
  'systemHealth:snapshot': null,
};

/** `events:snapshot`: what main holds per event, empty unless `held` names it. */
export function mockSnapshots(held: Partial<Record<SnapshotEvent, unknown>> = {}) {
  const all = { ...EMPTY_SNAPSHOTS, ...held };
  return vi.fn((channel: SnapshotEvent) => Promise.resolve({ success: true, data: all[channel] }));
}

type Channels = {
  invoke: (channel: string, ...args: unknown[]) => unknown;
  send: (channel: string, ...args: unknown[]) => unknown;
};

/**
 * Gives a mock table, keyed by channel, the bridge's `invoke` and `send`: each
 * calls the table's entry for its channel, read at the call, so a test that
 * swaps an entry (`api['events:snapshot'] = …`) is honoured.
 */
export function withChannels<T extends object>(table: T): T & Channels {
  const entries = table as Record<string, unknown>;
  const dispatch = (channel: string, ...args: unknown[]) => {
    const fn = entries[channel];
    if (typeof fn !== 'function') throw new Error(`No mock for ${channel}`);
    return (fn as (...a: unknown[]) => unknown)(...args);
  };
  return Object.assign(table, { invoke: dispatch, send: dispatch });
}

/** A vi.fn-backed stand-in for window.electronAPI, keyed by channel; add/override entries per test. */
export function makeElectronApiMock(overrides: Record<string, unknown> = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose on purpose: tests mockResolvedValue arbitrary IpcResponse shapes without fighting narrow inferred return types
  const ok = (data?: unknown): Promise<any> => Promise.resolve({ success: true, data });
  return withChannels({
    'project:list': vi.fn(() => ok([])),
    'task:list': vi.fn(() => ok([])),
    'task:orchestrator': vi.fn(() => ok(null)),
    'project:save': vi.fn(),
    'project:delete': vi.fn(() => ok(undefined)),
    'project:archive': vi.fn(() => ok(undefined)),
    'project:restore': vi.fn(() => ok(undefined)),
    'app:showOpenDialog': vi.fn(() => ok([])),
    'git:detect': vi.fn(() => ok({ isGitRepo: false, remote: null, branch: null })),
    'task:delete': vi.fn(() => ok(undefined)),
    'task:archive': vi.fn(() => ok(undefined)),
    'task:restore': vi.fn(() => ok(undefined)),
    'task:dropPendingPrompt': vi.fn(() => ok({ dropped: true })),
    'task:reorder': vi.fn(() => ok(undefined)),
    'task:create': vi.fn(),
    'task:update': vi.fn(),
    'settings:push': vi.fn(),
    'settings:change': vi.fn(() => ok(undefined)),
    // The generic subscription platform/bus is built on.
    on: vi.fn((_channel: string, _handler: (...args: unknown[]) => void) => () => {}),
    'prReview:setResolved': vi.fn(() => ok(undefined)),
    'prReview:submit': vi.fn(() => ok({ postedDraftIds: [] })),
    'prReview:reply': vi.fn(() => ok({ id: 'c', author: 'me', body: 'b', createdAt: '', url: '' })),
    'prReview:replyGeneral': vi.fn(() =>
      ok({ id: 'c', author: 'me', body: 'b', createdAt: '', url: '' }),
    ),
    'prReview:checkout': vi.fn(() => ok(null)),
    'prReview:setMode': vi.fn(() => ok(undefined)),
    'prReview:viewed': vi.fn(() => ok({})),
    'prReview:setViewed': vi.fn(() => ok(undefined)),
    'prReview:getSummary': vi.fn(() => ok(null)),
    'prReview:setSummary': vi.fn(() => ok(undefined)),
    'git:getStatus': vi.fn(() => ok(null)),
    'git:index': vi.fn(() => ok(undefined)),
    'git:discardFiles': vi.fn(() => ok(undefined)),
    'git:gitignoreAdd': vi.fn(() => ok(undefined)),
    'git:push': vi.fn(() => ok(undefined)),
    'watch:hold': vi.fn(() => ok(undefined)),
    'watch:release': vi.fn(() => ok(undefined)),
    'github:checkAvailable': vi.fn(() => ok(false)),
    'ado:checkConfigured': vi.fn(() => ok(false)),
    'pr:forCheckout': vi.fn(() => ok({ prs: [], linked: [] })),
    'pr:writeCiReport': vi.fn(() => ok(null)),
    'prReview:load': vi.fn(() => ok(null)),
    'pr:details': vi.fn(() => ok(null)),
    'pr:listProject': vi.fn(() => ok([])),
    'prReview:relevant': vi.fn(() => ok({ relevant: null, unreachable: 'failed', mode: null })),
    'git:currentBranch': vi.fn(() => ok(null)),
    'pty:getRemoteControlStates': vi.fn(() => ok({})),
    'events:snapshot': mockSnapshots(),
    'tokenStats:getGlobal': vi.fn(() => ok({ totalTokens: 0, totalCostUsd: 0, taskCount: 0 })),
    'memory:newCounts': vi.fn(() => ok({})),
    'memory:markSeen': vi.fn(() => ok(null)),
    'claude:detect': vi.fn(() =>
      ok({
        installed: true,
        version: '2.1.278 (Claude Code)',
        path: '/usr/local/bin/claude',
        minVersion: '2.1.257',
        supported: true,
        unsupportedReason: null,
      }),
    ),
    'autoUpdate:check': vi.fn(() => ok(undefined)),
    'autoUpdate:quitAndInstall': vi.fn(() => ok(undefined)),
    'claudeUpdate:restart': vi.fn(() => ok(undefined)),
    'claudeUpdate:cancel': vi.fn(() => ok(undefined)),
    'pty:kill': vi.fn(() => ok(undefined)),
    'pty:stopSession': vi.fn(() => ok(undefined)),
    'pty:clearSnapshot': vi.fn(),
    'session:stop': vi.fn(() => ok(undefined)),
    'session:remove': vi.fn(() => ok(undefined)),
    'session:adopt': vi.fn(() => ok(null)),
    'diffComments:list': vi.fn(() => ok([])),
    'diffComments:upsert': vi.fn((c: unknown) => ok(c)),
    'diffComments:delete': vi.fn(() => ok(undefined)),
    'diffComments:move': vi.fn(() => ok([])),
    'diffComments:pruneForTask': vi.fn(() => ok({ deleted: 0 })),
    ...overrides,
    // Channels and the bridge's own functions only: any other key fails type-check.
  } satisfies Partial<Record<keyof ElectronAPI | InvokeChannel | SendChannel, unknown>>);
}

/** Install a minimal window with electronAPI, memory localStorage and no reduced motion onto globalThis.
 *  Returns the storage so tests can assert/seed keys. Call resetWindow() in afterEach. */
export function installWindow(electronAPI: ReturnType<typeof makeElectronApiMock>): StorageLike {
  const storage = createMemoryStorage();
  (globalThis as unknown as { window: unknown }).window = {
    electronAPI,
    localStorage: storage,
    matchMedia: () => ({ matches: false }),
  };
  return storage;
}

export function resetWindow() {
  delete (globalThis as unknown as { window?: unknown }).window;
}
