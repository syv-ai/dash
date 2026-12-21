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

/** `--real-data`: a dev run on the installed app's data. */
const run = vi.hoisted(() => ({ realData: 'off' }));
vi.mock('@main/utils/realData', () => ({ realData: () => run.realData }));

import { runMigrations } from '../migrate';
import { DatabaseService } from '../DatabaseService';

const base = { projectId: 'p1', branch: 'b', path: '/repo/wt', name: 't' };
const column = (id: string) =>
  (raw.prepare('SELECT env FROM tasks WHERE id = ?').get(id) as { env: string | null }).env;

beforeEach(() => {
  Object.assign(keychain, { available: true, backend: 'gnome_libsecret', key: 0x5a });
  run.realData = 'off';
  raw = new Database(':memory:');
  db = drizzle(raw, { schema });
  runMigrations({ hasGit: () => false }, raw);
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
});

describe('DatabaseService task env, encrypted with the keychain', () => {
  it('keeps values encrypted under a keychain: the task shows names only, the session start reads them', () => {
    const database = new DatabaseService();
    const t = database.saveTask({ ...base, env: { API_URL: 'https://secret@host' } });
    expect(column(t.id)).not.toContain('secret');
    expect(t.env).toEqual({ API_URL: 'saved' });
    expect(database.readTaskEnv(t.id)).toEqual({
      env: { API_URL: 'https://secret@host' },
      unreadable: [],
    });
  });

  it('keeps values in plain text without a keychain (Linux basic_text too), still across restarts', () => {
    keychain.backend = 'basic_text';
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'linux' });
    try {
      const t = new DatabaseService().saveTask({ ...base, env: { SEAT: 'lead' } });
      expect(column(t.id)).toContain('lead');
      expect(new DatabaseService().readTaskEnv(t.id)).toEqual({
        env: { SEAT: 'lead' },
        unreadable: [],
      });
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('learns at a session start which values another keychain saved, and keeps one it cannot read as it is', () => {
    const t = new DatabaseService().saveTask({ ...base, env: { SEAT: 'lead', API_URL: 'x' } });
    keychain.key = 0x33;
    const other = new DatabaseService();
    // A list read never decrypts: the blobs read as saved until a start tries them.
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'saved', API_URL: 'saved' });
    expect(other.readTaskEnv(t.id).unreadable).toEqual(['SEAT', 'API_URL']);
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'unreadable', API_URL: 'unreadable' });
    // A var entered again is readable; one kept as it was stays unreadable.
    other.updateTask(t.id, { launchOptions: { env: { SEAT: null, API_URL: 'y' } } });
    expect(other.getTask(t.id)?.env).toEqual({ SEAT: 'unreadable', API_URL: 'saved' });
    keychain.key = 0x5a;
    const back = new DatabaseService();
    expect(back.readTaskEnv(t.id)).toEqual({ env: { SEAT: 'lead' }, unreadable: ['API_URL'] });
    expect(back.getTask(t.id)?.env).toEqual({ SEAT: 'saved', API_URL: 'unreadable' });
  });

  it('shows the vars a session start could not read on every read of the task', () => {
    const t = new DatabaseService().saveTask({ ...base, env: { SEAT: 'lead' } });
    keychain.key = 0x33;
    const other = new DatabaseService();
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

  it("forgets a task's unreadable vars once it, or its project, is deleted", () => {
    const t = new DatabaseService().saveTask({ ...base, env: { SEAT: 'lead' } });
    keychain.key = 0x33;
    const other = new DatabaseService();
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

  it("refuses every env write on a dev run on the installed app's data, and leaves the row", () => {
    const t = new DatabaseService().saveTask({ ...base, env: { SEAT: 'lead' } });
    const before = column(t.id);
    run.realData = 'on';
    const database = new DatabaseService();
    const refused = expect.objectContaining({
      code: 'VALIDATION',
      message: expect.stringMatching(/Change them in the installed Dash\.$/),
    });
    expect(() => database.updateTask(t.id, { launchOptions: { env: { SEAT: 'x' } } })).toThrow(
      refused,
    );
    expect(() => database.saveTask({ ...base, path: '/repo/other', env: { SEAT: 'x' } })).toThrow(
      refused,
    );
    expect(column(t.id)).toBe(before);
    // Everything else still saves: a rename, a task without env.
    database.updateTask(t.id, { name: 'renamed' });
    expect(database.getTask(t.id)?.name).toBe('renamed');
    database.updateTask(t.id, { launchOptions: { effort: 'high' } });
  });

  it('reads a value stored before encryption as saved and in plain text', () => {
    const database = new DatabaseService();
    const t = database.saveTask(base);
    raw.prepare('UPDATE tasks SET env = ? WHERE id = ?').run('{"SEAT":"lead"}', t.id);
    expect(database.getTask(t.id)?.env).toEqual({ SEAT: 'saved' });
    expect(database.readTaskEnv(t.id).env).toEqual({ SEAT: 'lead' });
  });

  it('applies a change naming every var: a value replaces, null keeps, a var left out goes', () => {
    const database = new DatabaseService();
    const t = database.saveTask({ ...base, env: { A: '1', B: '2', C: '3' } });
    database.updateTask(t.id, { launchOptions: { env: { A: null, B: 'two' } } });
    expect(database.readTaskEnv(t.id).env).toEqual({ A: '1', B: 'two' });
    database.updateTask(t.id, { launchOptions: { env: {} } });
    expect(column(t.id)).toBeNull();
    expect(database.getTask(t.id)?.env).toEqual({});
  });

  it('refuses to keep a value the task has no saved var for', () => {
    const database = new DatabaseService();
    const t = database.saveTask({ ...base, env: { A: '1' } });
    expect(() => database.updateTask(t.id, { launchOptions: { env: { B: null } } })).toThrow(
      expect.objectContaining({ message: 'B has no saved value to keep.', code: 'VALIDATION' }),
    );
    expect(database.readTaskEnv(t.id).env).toEqual({ A: '1' });
  });

  describe('the boot sweep', () => {
    const plainRow = (database: DatabaseService, env: string) => {
      const t = database.saveTask({ ...base, path: `/repo/${env.length}${Math.random()}` });
      raw.prepare('UPDATE tasks SET env = ? WHERE id = ?').run(env, t.id);
      return t.id;
    };

    it('encrypts plain values and leaves an encrypted row as it is', () => {
      const database = new DatabaseService();
      const legacy = plainRow(database, '{"SEAT":"lead"}');
      const marked = plainRow(database, '{"NOTE":{"plain":"hi"}}');
      const sealed = database.saveTask({ ...base, path: '/repo/s', env: { A: '1' } }).id;
      const before = column(sealed);
      database.sealPlainTaskEnvs({ skip: false });
      expect(column(legacy)).not.toContain('lead');
      expect(column(marked)).not.toContain('hi');
      expect(column(sealed)).toBe(before);
      expect(database.readTaskEnv(legacy).env).toEqual({ SEAT: 'lead' });
      expect(database.readTaskEnv(marked).env).toEqual({ NOTE: 'hi' });
    });

    it("goes on past a row it can't encrypt", () => {
      const database = new DatabaseService();
      const failing = plainRow(database, '{"A":"boom"}');
      const next = plainRow(database, '{"B":"fine"}');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      database.sealPlainTaskEnvs({ skip: false });
      expect(column(failing)).toBe('{"A":"boom"}');
      expect(column(next)).not.toContain('fine');
    });

    it('changes nothing without a keychain, or when told to skip', () => {
      const database = new DatabaseService();
      const id = plainRow(database, '{"SEAT":"lead"}');
      database.sealPlainTaskEnvs({ skip: true });
      keychain.available = false;
      database.sealPlainTaskEnvs({ skip: false });
      expect(column(id)).toBe('{"SEAT":"lead"}');
    });
  });
});
