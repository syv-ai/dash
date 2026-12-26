import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Database from 'better-sqlite3';

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  shell: { openPath: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));

const knownProjects = vi.hoisted(() => ({ paths: [] as string[] }));
const setMemorySeenAt = vi.hoisted(() => vi.fn());
const getMemorySeenAt = vi.hoisted(() => vi.fn((_id: string): number | null => null));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getProject: (id: string) =>
      knownProjects.paths.map((path) => ({ id: `id:${path}`, path })).find((p) => p.id === id),
    getProjectAt: (path: string) =>
      knownProjects.paths.includes(path) ? { id: `id:${path}`, path } : undefined,
    setMemorySeenAt,
    getMemorySeenAt,
    sqlite: () => db,
  },
}));

import { ipcMain, shell } from 'electron';
import { memoryContract } from '@shared/ipc/contracts';
import type { ProjectMemory } from '@shared/memory';
import { registerMemoryIpc } from '../memoryIpc';
import { runMigrations } from '@main/db';
import { memoryDates, resolveMemoryDir } from '@main/services/memory';

const db = new Database(':memory:');
runMigrations({ hasGit: () => false }, db);

describe("a memory channel's project path", () => {
  const [memoryProjectArgsSchema] = memoryContract['memory:get'].args;
  it('accepts an absolute project path', () => {
    expect(() => memoryProjectArgsSchema.parse({ projectPath: '/repos/dash' })).not.toThrow();
  });
  it('rejects a relative path', () => {
    expect(() => memoryProjectArgsSchema.parse({ projectPath: 'repos/dash' })).toThrow();
  });
  it('rejects a missing path', () => {
    expect(() => memoryProjectArgsSchema.parse({})).toThrow();
  });
});

describe('memory handlers', () => {
  let tmp: string;
  let project: string;
  const originalConfigDir = process.env.CLAUDE_CONFIG_DIR;
  const invoke = (channel: string, raw: unknown): Promise<unknown> => {
    const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
    if (!call) throw new Error(`${channel} not registered`);
    return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, raw));
  };
  const openDir = (raw: unknown) => invoke('memory:openDir', raw);

  beforeAll(() => registerMemoryIpc());

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-memipc-')));
    process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
    project = path.join(tmp, 'plain');
    fs.mkdirSync(project);
    knownProjects.paths = [project];
    vi.mocked(shell.openPath).mockReset().mockResolvedValue('');
  });

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = originalConfigDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('opens only the memory folder it computes itself', async () => {
    const dir = await resolveMemoryDir({ id: `id:${project}`, path: project });
    fs.mkdirSync(dir, { recursive: true });
    expect(await openDir({ projectPath: project })).toEqual({ success: true });
    expect(shell.openPath).toHaveBeenCalledWith(dir);
  });

  it('reports NOT_FOUND without opening anything when there is no folder', async () => {
    expect(await openDir({ projectPath: project })).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it("surfaces the OS's failure to open the folder", async () => {
    fs.mkdirSync(await resolveMemoryDir({ id: `id:${project}`, path: project }), {
      recursive: true,
    });
    vi.mocked(shell.openPath).mockResolvedValue('no handler');
    expect(await openDir({ projectPath: project })).toMatchObject({
      success: false,
      error: 'no handler',
    });
  });

  it('rejects a relative path without opening anything', async () => {
    expect(await openDir({ projectPath: 'plain' })).toMatchObject({ success: false });
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it("refuses a folder that is not one of Dash's projects, on every channel", async () => {
    const stranger = path.join(tmp, 'stranger');
    fs.mkdirSync(await resolveMemoryDir({ id: `id:${stranger}`, path: stranger }), {
      recursive: true,
    });
    for (const channel of ['memory:get', 'memory:openDir', 'memory:delete']) {
      expect(await invoke(channel, { projectPath: stranger, file: 'a.md' }), channel).toMatchObject(
        { success: false, code: 'NOT_FOUND' },
      );
    }
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it("marks only one of Dash's projects seen, and answers when it was last seen before", async () => {
    // A look recorded as it is asked for would answer itself, not the one before.
    getMemorySeenAt.mockReturnValue(1000);
    setMemorySeenAt.mockReset().mockImplementation((_id, at: number) => {
      getMemorySeenAt.mockReturnValue(at);
    });
    expect(await invoke('memory:markSeen', { projectId: 'id:nope' })).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(setMemorySeenAt).not.toHaveBeenCalled();
    expect(await invoke('memory:markSeen', { projectId: `id:${project}` })).toEqual({
      success: true,
      data: { seenBefore: 1000 },
    });
    expect(setMemorySeenAt).toHaveBeenCalledWith(`id:${project}`, expect.any(Number));
  });

  it("reads a project's memory through the handler", async () => {
    const dir = await resolveMemoryDir({ id: `id:${project}`, path: project });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.md'), '---\nname: A\n---\nbody');
    expect(await invoke('memory:get', { projectPath: project })).toMatchObject({
      success: true,
      data: { dir, exists: true, index: null, entries: [{ file: 'a.md', name: 'A' }] },
    });
  });

  it('answers when a memory that came after the first read was added', async () => {
    db.prepare(`INSERT INTO projects (id, name, path) VALUES (?, 'p', ?)`).run(
      `id:${project}`,
      project,
    );
    const dir = await resolveMemoryDir({ id: `id:${project}`, path: project });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'old.md'), 'x');
    await invoke('memory:get', { projectPath: project });
    fs.writeFileSync(path.join(dir, 'new.md'), 'x');
    const { data } = (await invoke('memory:get', { projectPath: project })) as {
      data: ProjectMemory;
    };
    expect(Object.fromEntries(data.entries.map((e) => [e.file, e.addedAt]))).toEqual({
      'old.md': null,
      'new.md': fs.statSync(path.join(dir, 'new.md')).mtimeMs,
    });
    memoryDates.dispose();
  });
});
