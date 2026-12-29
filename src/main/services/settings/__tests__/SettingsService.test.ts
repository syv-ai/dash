import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mainSettingDefaults } from '@shared/mainSettings';

const m = vi.hoisted(() => ({
  broadcast: vi.fn(),
  keychain: true,
  /** Which keychain this build has: a blob opens only under its own. */
  key: 'a',
  writable: true,
}));
vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('@main/utils/broadcast', () => ({ broadcast: m.broadcast }));
vi.mock('@main/utils/keychain', () => ({
  keychainAvailable: () => m.keychain,
  secretsWritable: () => m.writable,
  encryptSecret: (text: string) => Buffer.from(`${m.key}:${text}`).toString('base64'),
  decryptSecret: (blob: string) => {
    const [key, text] = Buffer.from(blob, 'base64').toString().split(':');
    return key === m.key ? text! : null;
  },
}));

import { SettingsService } from '../SettingsService';

const DEFAULTS = mainSettingDefaults(process.platform === 'darwin');
/** `app_settings`, as the database holds it. */
let stored: Record<string, string>;
const db = {
  getAppSettings: () => new Map(Object.entries(stored)),
  setAppSettings: (values: Readonly<Record<string, string>>) => void Object.assign(stored, values),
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
  Object.assign(m, { keychain: true, key: 'a', writable: true });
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

  it('are named where this build can’t read them, until they are set again', () => {
    known().service.change({ customClaudeEnvVars: SECRET });
    m.key = 'b';
    const { service } = start();
    expect(service.unreadableEnvVars()).toEqual(['TOKEN']);
    service.change({ syncShellEnv: true });
    m.key = 'a';
    expect(start().service.read().customClaudeEnvVars).toEqual(SECRET);
    m.key = 'b';
    service.change({ customClaudeEnvVars: { TOKEN: 'new' } });
    expect(service.unreadableEnvVars()).toEqual([]);
    expect(start().service.read().customClaudeEnvVars).toEqual({ TOKEN: 'new' });
  });

  it('are not changed by a run that mustn’t write secrets', () => {
    const { service } = known();
    m.writable = false;
    expect(() => service.change({ customClaudeEnvVars: SECRET })).toThrow(/installed Dash/);
    expect(service.read().customClaudeEnvVars).toEqual({});
  });
});
