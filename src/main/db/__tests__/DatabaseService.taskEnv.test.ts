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
      encryptString: (text: string) => {
        // A keychain that refuses this one write (a denied prompt).
        if (text === 'boom') throw new Error('User interaction is not allowed.');
        return Buffer.concat([
          Buffer.from('v10'),
          Buffer.from([keychain.key]),
          xor(Buffer.from(text), keychain.key),
        ]);
      },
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

describe('DatabaseService task env, encrypted with the keychain', () => {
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

  it('learns at a session start which values another keychain saved, and keeps one it cannot read as it is', async () => {
    const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead', API_URL: 'x' } });
    keychain.key = 0x33;
    const other = await freshRun();
    // A list read never decrypts: the blobs read as saved until a start tries them.
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'saved', API_URL: 'saved' });
    expect(other.readTaskEnv(t.id).unreadable).toEqual(['SEAT', 'API_URL']);
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'unreadable', API_URL: 'unreadable' });
    // A var entered again is readable; one kept as it was stays unreadable.
    other.updateTask(t.id, { launchOptions: { env: { SEAT: null, API_URL: 'y' } } });
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'unreadable', API_URL: 'saved' });
    keychain.key = 0x5a;
    const back = await freshRun();
    expect(back.readTaskEnv(t.id)).toEqual({ env: { SEAT: 'lead' }, unreadable: ['API_URL'] });
    expect(back.getTask(t.id)?.env).toEqual({ SEAT: 'saved', API_URL: 'unreadable' });
  });

  it('shows the vars a session start could not read on every read of the task', async () => {
    const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead' } });
    keychain.key = 0x33;
    const other = await freshRun();
    other.setTaskSession(t.id, { jobId: 'j1', sessionId: 's1' });
    other.readTaskEnv(t.id);
    const unreadable = { SEAT: 'unreadable' };
    expect(other.getTask(t.id)?.env).toEqual(unreadable);
    expect(other.getTasks('p1').map((task) => task.env)).toEqual([unreadable]);
    expect(other.getTasksByPath(base.path).map((task) => task.env)).toEqual([unreadable]);
    expect(other.getTaskByPath(base.path)?.env).toEqual(unreadable);
    expect(other.getTaskByJobId('j1')?.env).toEqual(unreadable);
    expect(other.getTasksWithSessions().map((task) => task.env)).toEqual([unreadable]);
  });

  it("forgets a task's unreadable vars once it, or its project, is deleted", async () => {
    const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead' } });
    keychain.key = 0x33;
    const other = await freshRun();
    other.readTaskEnv(t.id);
    other.deleteTask(t.id);
    expect(other.saveTask({ ...base, id: t.id, env: { SEAT: 'x' } }).env).toEqual({
      SEAT: 'saved',
    });
    keychain.key = 0x5a;
    expect(other.readTaskEnv(t.id).unreadable).toEqual(['SEAT']);
    other.deleteProject('p1');
    raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    expect(other.saveTask({ ...base, id: t.id, env: { SEAT: 'x' } }).env).toEqual({
      SEAT: 'saved',
    });
  });

  it("refuses every env write on a dev run on the installed app's data, and leaves the row", async () => {
    const t = (await freshRun()).saveTask({ ...base, env: { SEAT: 'lead' } });
    const before = column(t.id);
    vi.resetModules();
    (await import('@main/utils/realData')).setRealData('on');
    const { DatabaseService } = await import('../DatabaseService');
    const refused = expect.objectContaining({
      code: 'VALIDATION',
      message: expect.stringMatching(/Change them in the installed Dash\.$/),
    });
    expect(() =>
      DatabaseService.updateTask(t.id, { launchOptions: { env: { SEAT: 'x' } } }),
    ).toThrow(refused);
    expect(() =>
      DatabaseService.saveTask({ ...base, path: '/repo/other', env: { SEAT: 'x' } }),
    ).toThrow(refused);
    expect(column(t.id)).toBe(before);
    // Everything else still saves: a rename, a task without env.
    DatabaseService.updateTask(t.id, { name: 'renamed' });
    expect(DatabaseService.getTask(t.id)?.name).toBe('renamed');
    DatabaseService.updateTask(t.id, { launchOptions: { effort: 'high' } });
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
    DatabaseService.updateTask(t.id, { launchOptions: { env: { A: null, B: 'two' } } });
    expect(DatabaseService.readTaskEnv(t.id).env).toEqual({ A: '1', B: 'two' });
    DatabaseService.updateTask(t.id, { launchOptions: { env: {} } });
    expect(column(t.id)).toBeNull();
    expect(DatabaseService.getTask(t.id)?.env).toEqual({});
  });

  it('refuses to keep a value the task has no saved var for', async () => {
    const DatabaseService = await freshRun();
    const t = DatabaseService.saveTask({ ...base, env: { A: '1' } });
    expect(() => DatabaseService.updateTask(t.id, { launchOptions: { env: { B: null } } })).toThrow(
      expect.objectContaining({ message: 'B has no saved value to keep.', code: 'VALIDATION' }),
    );
    expect(DatabaseService.readTaskEnv(t.id).env).toEqual({ A: '1' });
  });

  describe('the boot sweep', () => {
    const plainRow = (DatabaseService: Awaited<ReturnType<typeof freshRun>>, env: string) => {
      const t = DatabaseService.saveTask({ ...base, path: `/repo/${env.length}${Math.random()}` });
      raw.prepare('UPDATE tasks SET env = ? WHERE id = ?').run(env, t.id);
      return t.id;
    };

    it('encrypts plain values and leaves an encrypted row as it is', async () => {
      const DatabaseService = await freshRun();
      const legacy = plainRow(DatabaseService, '{"SEAT":"lead"}');
      const marked = plainRow(DatabaseService, '{"NOTE":{"plain":"hi"}}');
      const sealed = DatabaseService.saveTask({ ...base, path: '/repo/s', env: { A: '1' } }).id;
      const before = column(sealed);
      DatabaseService.sealPlainTaskEnvs({ skip: false });
      expect(column(legacy)).not.toContain('lead');
      expect(column(marked)).not.toContain('hi');
      expect(column(sealed)).toBe(before);
      expect(DatabaseService.readTaskEnv(legacy).env).toEqual({ SEAT: 'lead' });
      expect(DatabaseService.readTaskEnv(marked).env).toEqual({ NOTE: 'hi' });
    });

    it("goes on past a row it can't encrypt", async () => {
      const DatabaseService = await freshRun();
      const failing = plainRow(DatabaseService, '{"A":"boom"}');
      const next = plainRow(DatabaseService, '{"B":"fine"}');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      DatabaseService.sealPlainTaskEnvs({ skip: false });
      expect(column(failing)).toBe('{"A":"boom"}');
      expect(column(next)).not.toContain('fine');
    });

    it('changes nothing without a keychain, or when told to skip', async () => {
      const DatabaseService = await freshRun();
      const id = plainRow(DatabaseService, '{"SEAT":"lead"}');
      DatabaseService.sealPlainTaskEnvs({ skip: true });
      keychain.available = false;
      DatabaseService.sealPlainTaskEnvs({ skip: false });
      expect(column(id)).toBe('{"SEAT":"lead"}');
    });
  });
});
