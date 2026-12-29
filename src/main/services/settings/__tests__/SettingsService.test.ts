import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mainSettingDefaults } from '@shared/mainSettings';

const m = vi.hoisted(() => ({
  broadcast: vi.fn(),
  keychain: true,
  /** Which keychain this build has: a blob opens only under its own. */
  key: 'a',
  realData: 'off',
  /** The database takes nothing. */
  isFull: false,
}));
vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('@main/utils/broadcast', () => ({ broadcast: m.broadcast }));
vi.mock('@main/utils/keychain', () => ({
  keychainAvailable: () => m.keychain,
  secretsWritable: () => m.realData === 'off',
  encryptSecret: (text: string) => Buffer.from(`${m.key}:${text}`).toString('base64'),
  decryptSecret: (blob: string) => {
    const [key, text] = Buffer.from(blob, 'base64').toString().split(':');
    return key === m.key ? text! : null;
  },
}));

vi.mock('@main/utils/realData', () => ({ realData: () => m.realData }));
const caught = vi.hoisted(() => vi.fn());
vi.mock('@shared/caught', async (original) => ({ ...(await original<object>()), caught }));

import { SettingsService } from '../SettingsService';

const DEFAULTS = mainSettingDefaults(process.platform === 'darwin');
/** `app_settings`, as the database holds it. */
let stored: Record<string, string>;
const db = {
  getAppSettings: () => new Map(Object.entries(stored)),
  setAppSettings: (values: Readonly<Record<string, string>>) => {
    if (m.isFull) throw new Error('database or disk is full');
    Object.assign(stored, values);
  },
};

/** Dash started on the same database: the service, and what it told its readers. */
function start() {
  const service = new SettingsService(db);
  const listener = vi.fn();
  service.start(listener);
  return { service, listener };
}
/** One whose settings are main's already, as from the second start on. */
function known() {
  start().service.adopt({});
  return start();
}
const rows = () => JSON.stringify(stored);

beforeEach(() => {
  Object.assign(m, { keychain: true, key: 'a', realData: 'off', isFull: false });
  caught.mockClear();
  m.broadcast.mockClear();
  stored = {};
});

describe('the settings main keeps', () => {
  it('are each told at the start, with no window, at their defaults until set', () => {
    const { service, listener } = known();
    expect(service.read()).toEqual(DEFAULTS);
    expect(Object.fromEntries(listener.mock.calls)).toEqual(DEFAULTS);
    expect(listener).toHaveBeenCalledWith('syncShellEnv', false, { isChange: false });
  });

  it('are all told before what goes by several of them', () => {
    known();
    const heard: string[] = [];
    new SettingsService(db).start(
      (key) => heard.push(key),
      () => heard.push('known'),
    );
    expect(heard.indexOf('known')).toBe(Object.keys(DEFAULTS).length);
  });

  it('hold a change over a restart, told once to its reader and to every window', () => {
    const { service, listener } = known();
    listener.mockClear();
    service.change({ showConversation: true, orchestratorPrompt: '' });
    expect(listener.mock.calls).toEqual([
      ['showConversation', true, { isChange: true }],
      ['orchestratorPrompt', '', { isChange: true }],
    ]);
    const now = { ...DEFAULTS, showConversation: true, orchestratorPrompt: '' };
    expect(m.broadcast).toHaveBeenCalledExactlyOnceWith('settings:values', now);
    expect(start().service.read()).toEqual(now);
  });

  it('tell nobody anything before the first window has said what it kept', () => {
    const { service, listener } = start();
    expect(listener).not.toHaveBeenCalled();
    expect(service.adopt({ syncShellEnv: true }).syncShellEnv).toBe(true);
    expect(listener).toHaveBeenCalledWith('syncShellEnv', true, { isChange: false });
  });

  it('drop only a stored value that isn’t one', () => {
    known().service.change({ syncShellEnv: true });
    db.setAppSettings({ effortLevel: '"extreme"', memoryWarning: '{' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(start().service.read()).toEqual({ ...DEFAULTS, syncShellEnv: true });
  });

  it('go on with the rest where one reader fails', () => {
    known();
    const service = new SettingsService(db);
    const heard: string[] = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    service.start((key) => {
      if (key === 'syncShellEnv') throw new Error('boom');
      heard.push(key);
    });
    expect(heard).toHaveLength(Object.keys(DEFAULTS).length - 1);
  });
});

describe('the environment variables', () => {
  const SECRET = { TOKEN: 'hunter2' };

  it('are stored encrypted', () => {
    known().service.change({ customClaudeEnvVars: SECRET });
    expect(rows()).not.toContain('hunter2');
    expect(start().service.read().customClaudeEnvVars).toEqual(SECRET);
  });

  it('are kept plain without a keychain, and encrypted once there is one', () => {
    m.keychain = false;
    known().service.change({ customClaudeEnvVars: SECRET });
    expect(rows()).toContain('hunter2');
    m.keychain = true;
    expect(start().service.read().customClaudeEnvVars).toEqual(SECRET);
    expect(rows()).not.toContain('hunter2');
  });

  it('this build can’t read are named, and each kept until it is replaced or removed', () => {
    known().service.change({ customClaudeEnvVars: { TOKEN: 'hunter2', URL: 'u', OLD: 'o' } });
    m.key = 'b';
    const { service } = start();
    expect(service.read().customClaudeEnvVars).toEqual({ TOKEN: null, URL: null, OLD: null });

    // As the editor sends the list: one added, one replaced, one removed, one left.
    service.change({ customClaudeEnvVars: { TOKEN: null, URL: 'new', ADDED: 'a' } });
    expect(service.unreadableEnvVars()).toEqual(['TOKEN']);
    const now = { TOKEN: null, URL: 'new', ADDED: 'a' };
    expect(start().service.read().customClaudeEnvVars).toEqual(now);
    m.key = 'a';
    expect(start().service.read().customClaudeEnvVars.TOKEN).toBe('hunter2');
  });
});

describe('a move that can’t be stored', () => {
  const KEPT = { syncShellEnv: true, customClaudeEnvVars: { TOKEN: 'hunter2' } };

  it('holds for the run, said once, and is asked for again at the next start', () => {
    m.isFull = true;
    const { service, listener } = start();
    expect(service.adopt(KEPT)).toMatchObject(KEPT);
    expect(listener).toHaveBeenCalledWith('customClaudeEnvVars', KEPT.customClaudeEnvVars, {
      isChange: false,
    });
    service.adopt({});
    expect(service.read()).toMatchObject(KEPT);
    expect(caught).toHaveBeenCalledOnce();

    m.isFull = false;
    const next = start();
    expect(next.listener).not.toHaveBeenCalled();
    expect(next.service.adopt(KEPT)).toMatchObject(KEPT);
    expect(start().service.read()).toMatchObject(KEPT);
  });

  it('is stored with the first change that can be, which the next start doesn’t undo', () => {
    m.isFull = true;
    const { service } = start();
    service.adopt(KEPT);
    expect(() => service.change({ syncShellEnv: false })).toThrow();
    expect(service.read()).toMatchObject(KEPT);
    m.isFull = false;
    service.change({ syncShellEnv: false });
    const next = start().service;
    next.adopt(KEPT);
    expect(next.read()).toMatchObject({ ...KEPT, syncShellEnv: false });
  });

  it('is asked for again too where the window couldn’t read what it kept', () => {
    const { service, listener } = start();
    expect(service.adopt(null)).toEqual(DEFAULTS);
    expect(listener).toHaveBeenCalled();
    expect(start().service.adopt(KEPT)).toMatchObject(KEPT);
  });
});

it('a dev run on the installed app’s data changes its settings for that run only', () => {
  known().service.change({ effortLevel: 'high', customClaudeEnvVars: { TOKEN: 'hunter2' } });
  const before = rows();
  // That app's keychain isn't this build's.
  Object.assign(m, { realData: 'on', key: 'b' });
  const { service, listener } = start();
  service.change({ effortLevel: 'low', customClaudeEnvVars: { TOKEN: 'mine' } });
  service.change({ syncShellEnv: true });
  const now = { effortLevel: 'low', customClaudeEnvVars: { TOKEN: 'mine' }, syncShellEnv: true };
  expect(service.read()).toMatchObject(now);
  expect(m.broadcast).toHaveBeenLastCalledWith('settings:values', expect.objectContaining(now));
  expect(listener).toHaveBeenCalledWith('effortLevel', 'low', { isChange: true });
  expect(rows()).toBe(before);
});
