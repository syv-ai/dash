import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';

// Only the app instance's test reaches these; the rest inject their own.
const broadcast = vi.fn();
const getTask = vi.fn();
vi.mock('@main/utils/broadcast', () => ({ broadcast: (...a: unknown[]) => broadcast(...a) }));
vi.mock('@main/db', () => ({ databaseService: { getTask: (id: string) => getTask(id) } }));

import { ScratchpadWatcher } from '../ScratchpadWatcher';

/** The task ids the renderer was told of, in order. */
const sent: string[] = [];
const tasks: Record<string, { path: string; sessionId: string | null; jobId?: string }> = {};
let watcher: ScratchpadWatcher;

beforeEach(() => {
  sent.length = 0;
  watcher = new ScratchpadWatcher({
    getTask: (id) => (tasks[id] ? { jobId: null, ...tasks[id] } : undefined),
    notify: (taskId) => sent.push(taskId),
  });
});

afterEach(() => watcher.dispose());

describe('ScratchpadWatcher', () => {
  it('derives the dir from the recorded session until a payload names one', () => {
    tasks.t1 = { path: '/r/wt', sessionId: 'abc' };
    if (process.platform !== 'win32') {
      expect(watcher.dirFor('t1')).toMatch(/\/claude-\d+\/-r-wt\/abc\/scratchpad$/);
    }
    watcher.note('t1', {
      session_id: 'abc',
      scratchpad_dir: '/custom/claude-1/-r-wt/abc/scratchpad',
    });
    expect(watcher.dirFor('t1')).toBe(path.resolve('/custom/claude-1/-r-wt/abc/scratchpad'));
    expect(sent).toEqual(['t1']);
  });

  it('tells the renderer only when the dir changes', () => {
    tasks.t2 = { path: '/r', sessionId: null };
    expect(watcher.dirFor('t2')).toBeNull();
    const payload = { session_id: 's', scratchpad_dir: '/x/s/scratchpad' };
    watcher.note('t2', payload);
    watcher.note('t2', payload);
    watcher.note('t2', { session_id: 's', scratchpad_dir: 'not absolute' });
    expect(sent).toHaveLength(1);
  });

  it('reads a missing scratchpad as an empty one', async () => {
    tasks.t3 = { path: '/r', sessionId: null };
    watcher.note('t3', { session_id: 'q', scratchpad_dir: '/nowhere/q/scratchpad' });
    expect(await watcher.read('t3')).toEqual({
      dir: path.resolve('/nowhere/q/scratchpad'),
      jobId: null,
      exists: false,
      listing: { files: [], dirs: [] },
    });
  });

  it("prefers the background job's tmp folder while the job exists, and names the job", async () => {
    const config = mkdtempSync(path.join(tmpdir(), 'cfg-'));
    const was = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      tasks.t4 = { path: '/r', sessionId: 's4', jobId: 'job4' };
      watcher.note('t4', { session_id: 's4', scratchpad_dir: '/t/s4/scratchpad' });
      expect(watcher.dirFor('t4')).toBe(path.resolve('/t/s4/scratchpad'));
      mkdirSync(path.join(config, 'jobs/job4'), { recursive: true });
      sent.length = 0;
      watcher.note('t4', { session_id: 's4', scratchpad_dir: '/t/s4/scratchpad' });
      expect(watcher.dirFor('t4')).toBe(path.join(config, 'jobs/job4/tmp'));
      expect(sent).toEqual(['t4']);
      expect(await watcher.read('t4')).toMatchObject({
        dir: path.join(config, 'jobs/job4/tmp'),
        jobId: 'job4',
        exists: false,
      });
    } finally {
      process.env.CLAUDE_CONFIG_DIR = was;
      await removeDir(config);
    }
  });
});

describe('the app instance', () => {
  it("reads the task from the database and tells every window of the dir's move", () => {
    getTask.mockReturnValue({ path: '/r', sessionId: null, jobId: null });
    const app = new ScratchpadWatcher();
    try {
      app.note('d1', { session_id: 'd', scratchpad_dir: '/x/d/scratchpad' });
      expect(getTask).toHaveBeenCalledWith('d1');
      expect(broadcast).toHaveBeenCalledExactlyOnceWith('agent:scratchpadChanged', {
        taskId: 'd1',
      });
    } finally {
      app.dispose();
    }
  });
});

describe('the scratchpad watch', { timeout: 20_000 }, () => {
  let root: string;
  const told = (taskId: string) => sent.filter((id) => id === taskId).length;
  /** Longer than the debounce: a change that was going to be told has been. */
  const quiet = () => new Promise((r) => setTimeout(r, 600));
  /** Write into `dir` until `taskId` is told: a watch just armed can miss the first event. */
  async function writeUntilTold(taskId: string, dir: string): Promise<void> {
    const start = Date.now();
    while (told(taskId) === 0) {
      if (Date.now() - start > 15_000) throw new Error('timed out');
      writeFileSync(path.join(dir, `f${Date.now()}`), 'x');
      await quiet();
    }
  }
  /** A real scratchpad folder, named to the task by a payload, then the sent log cleared. */
  function named(taskId: string, name: string): string {
    const dir = path.join(root, name, 'scratchpad');
    mkdirSync(dir, { recursive: true });
    tasks[taskId] = { path: '/r', sessionId: null };
    watcher.note(taskId, { session_id: name, scratchpad_dir: dir });
    sent.length = 0;
    return dir;
  }

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'dash-scratch-')));
  });
  afterEach(async () => {
    // Before the file's own dispose: Windows deletes no watched folder.
    watcher.dispose();
    await removeDir(root);
  });

  it('tells the renderer of a file written in the watched scratchpad', async () => {
    const dir = named('w1', 's1');
    watcher.watch('w1');
    await writeUntilTold('w1', dir);
    expect(sent[0]).toBe('w1');
  });

  it('tells nothing once unwatched', async () => {
    const dir = named('w2', 's2');
    watcher.watch('w2');
    watcher.unwatch('w2');
    watcher.unwatch('w2');
    writeFileSync(path.join(dir, 'a'), 'x');
    await quiet();
    expect(told('w2')).toBe(0);
  });

  it('moves the watch to the folder a later payload names', async () => {
    const first = named('w3', 's3a');
    watcher.watch('w3');
    const second = path.join(root, 's3b', 'scratchpad');
    mkdirSync(second, { recursive: true });
    watcher.note('w3', { session_id: 's3b', scratchpad_dir: second });
    expect(told('w3')).toBe(1);
    // FSEvents can replay the new folder's creation to its fresh watch.
    await quiet();
    sent.length = 0;
    writeFileSync(path.join(first, 'old'), 'x');
    await quiet();
    expect(told('w3')).toBe(0);
    await writeUntilTold('w3', second);
  });

  it('closes every watch at stop', async () => {
    const a = named('w4', 's4');
    const b = named('w5', 's5');
    watcher.watch('w4');
    watcher.watch('w5');
    watcher.dispose();
    writeFileSync(path.join(a, 'a'), 'x');
    writeFileSync(path.join(b, 'b'), 'x');
    await quiet();
    expect(sent).toEqual([]);
  });

  it("forgets a deleted task's folders and closes its watch", async () => {
    const dir = named('w7', 's7');
    watcher.watch('w7');
    watcher.forget('w7');
    delete tasks.w7;
    expect(watcher.dirFor('w7')).toBeNull();
    writeFileSync(path.join(dir, 'a'), 'x');
    await quiet();
    expect(told('w7')).toBe(0);
  });

  it('watches nothing once disposed, so a hold during quit opens no watch', async () => {
    watcher.dispose();
    // A payload still names its folder as Dash quits.
    const dir = named('w9', 's9');
    watcher.watch('w9');
    writeFileSync(path.join(dir, 'a'), 'x');
    await quiet();
    expect(told('w9')).toBe(0);
  });

  it('forgets every folder it was named at dispose', () => {
    named('w8', 's8');
    watcher.dispose();
    expect(watcher.dirFor('w8')).toBeNull();
  });

  it('notes no folder once disposed, as hooks still arrive while Dash quits', () => {
    watcher.dispose();
    tasks.w10 = { path: '/r', sessionId: null };
    watcher.note('w10', { session_id: 's10', scratchpad_dir: path.join(root, 's10') });
    expect(watcher.dirFor('w10')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('a task with no session watches nothing until one is named', async () => {
    tasks.w6 = { path: '/r', sessionId: null };
    watcher.watch('w6');
    const dir = path.join(root, 's6', 'scratchpad');
    mkdirSync(dir, { recursive: true });
    watcher.note('w6', { session_id: 's6', scratchpad_dir: dir });
    expect(told('w6')).toBe(1);
    sent.length = 0;
    await writeUntilTold('w6', dir);
  });
});
