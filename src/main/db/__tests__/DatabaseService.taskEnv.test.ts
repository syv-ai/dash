import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../schema';

/* A keychain as safeStorage presents it: a `v10` blob under this machine's
 * key, which another key (another build's or machine's keychain) can't open. */
const keychain = vi.hoisted(() => ({ available: true, backend: 'gnome_libsecret', key: 0x5a }));

vi.mock('electron', () => {
  const xor = (bytes: Buffer, key: number) => Buffer.from(bytes.map((b) => b ^ key ^ 0x80));
  return {
    safeStorage: {
      isEncryptionAvailable: () => keychain.available,
      getSelectedStorageBackend: () => keychain.backend,
      encryptString: (text: string) =>
        Buffer.concat([
          Buffer.from('v10'),
          Buffer.from([keychain.key]),
          xor(Buffer.from(text), keychain.key),
        ]),
      decryptString: (blob: Buffer) => {
        if (blob.subarray(0, 3).toString() !== 'v10' || blob[3] !== keychain.key) {
          throw new Error('Error while decrypting the ciphertext');
        }
        return xor(blob.subarray(4), keychain.key).toString();
      },
    },
  };
});

let raw: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
vi.mock('../client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: () => db }));

import { runMigrations } from '../migrate';

/** The service as a fresh Dash run sees it, over the same database. */
async function freshRun() {
  vi.resetModules();
  return (await import('../DatabaseService')).DatabaseService;
}

const base = { projectId: 'p1', branch: 'b', path: '/repo/wt', name: 't' };
const column = (id: string) =>
  (raw.prepare('SELECT env FROM tasks WHERE id = ?').get(id) as { env: string | null }).env;

beforeEach(() => {
  Object.assign(keychain, { available: true, backend: 'gnome_libsecret', key: 0x5a });
  raw = new Database(':memory:');
  db = drizzle(raw, { schema });
  runMigrations({ hasGit: () => false });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
});

describe('DatabaseService task env (D159)', () => {
  it('keeps values encrypted under a keychain: the task shows names only, the session start reads them', async () => {
    const DatabaseService = await freshRun();
    const t = DatabaseService.saveTask({ ...base, env: { API_URL: 'https://secret@host' } });
    expect(column(t.id)).not.toContain('secret');
    expect(t.env).toEqual({ API_URL: 'saved' });
    expect(DatabaseService.readTaskEnv(t.id)).toEqual({
      env: { API_URL: 'https://secret@host' },
      unreadable: [],
    });
  });

  it('keeps values in plain text without a keychain (Linux basic_text too), still across restarts', async () => {
    keychain.backend = 'basic_text';
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'linux' });
    try {
      const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead' } });
      expect(column(t.id)).toContain('lead');
      expect((await freshRun()).readTaskEnv(t.id)).toEqual({
        env: { SEAT: 'lead' },
        unreadable: [],
      });
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('names a value another keychain saved as unreadable, and keeps one Dash cannot read as it is', async () => {
    const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead', API_URL: 'x' } });
    keychain.key = 0x33;
    const other = await freshRun();
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'unreadable', API_URL: 'unreadable' });
    other.setTaskLaunchOptions(t.id, { env: { SEAT: null, API_URL: 'y' } });
    keychain.key = 0x5a;
    const back = await freshRun();
    expect(back.getTask(t.id)?.env).toEqual({ SEAT: 'saved', API_URL: 'unreadable' });
    expect(back.readTaskEnv(t.id)).toEqual({ env: { SEAT: 'lead' }, unreadable: ['API_URL'] });
  });

  it('reads a value stored before encryption as saved and in plain text', async () => {
    const DatabaseService = await freshRun();
    const t = DatabaseService.saveTask(base);
    raw.prepare('UPDATE tasks SET env = ? WHERE id = ?').run('{"SEAT":"lead"}', t.id);
    expect(DatabaseService.getTask(t.id)?.env).toEqual({ SEAT: 'saved' });
    expect(DatabaseService.readTaskEnv(t.id).env).toEqual({ SEAT: 'lead' });
  });

  it('applies a change naming every var: a value replaces, null keeps, a var left out goes', async () => {
    const DatabaseService = await freshRun();
    const t = DatabaseService.saveTask({ ...base, env: { A: '1', B: '2', C: '3' } });
    DatabaseService.setTaskLaunchOptions(t.id, { env: { A: null, B: 'two' } });
    expect(DatabaseService.readTaskEnv(t.id).env).toEqual({ A: '1', B: 'two' });
    DatabaseService.setTaskLaunchOptions(t.id, { env: {} });
    expect(column(t.id)).toBeNull();
    expect(DatabaseService.getTask(t.id)?.env).toEqual({});
  });

  it('refuses to keep a value the task has no saved var for', async () => {
    const DatabaseService = await freshRun();
    const t = DatabaseService.saveTask({ ...base, env: { A: '1' } });
    expect(() => DatabaseService.setTaskLaunchOptions(t.id, { env: { B: null } })).toThrow(
      'B has no saved value to keep.',
    );
    expect(DatabaseService.readTaskEnv(t.id).env).toEqual({ A: '1' });
  });
});
