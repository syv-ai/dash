import { trimEnd } from '@shared/trimChars';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { runInit } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import type { WorkingFiles } from '../rangeTracker';

/*
 * The boot module that follows the task list for the working files'
 * trackers: whose a file is, and when the trackers hear the tasks changed.
 */

const ranges = vi.hoisted(() => ({
  files: null as WorkingFiles | null,
  tracker: { opened: vi.fn(), closed: vi.fn(), retask: vi.fn(), dispose: vi.fn() },
}));
vi.mock('../rangeTracker', () => ({
  workingRanges: (files: WorkingFiles) => {
    ranges.files = files;
    return ranges.tracker;
  },
}));
// The registry's uris, without Monaco: file://<abs>.
vi.mock('@renderer/features/editor/browser', () => ({
  isDirty: () => false,
  onWorkingModel: () => () => {},
  workingPathIn: (dir: string, uri: string) => {
    const prefix = `file://${trimEnd(dir, '/')}/`;
    return uri.startsWith(prefix) ? uri.slice(prefix.length) : null;
  },
}));

const { commentRangesModule } = await import('../workingRangesModule');

const task = (id: string, path: string, over: Partial<Task> = {}): Task =>
  ({ id, projectId: 'p', path, archivedAt: null, totalTokens: 0, ...over }) as Task;
const tasksAre = (...tasks: Task[]) => useProjects.setState({ tasksByProject: { p: tasks } });

let stop: () => void;
beforeEach(() => {
  tasksAre(
    task('main', '/repo'),
    task('wt', '/repo/.claude/worktrees/wt'),
    task('twin', '/repo/.claude/worktrees/wt/'),
    task('old', '/repo/.claude/worktrees/wt/src', { archivedAt: '2026-11-01' }),
  );
  stop = runInit(commentRangesModule.init);
  ranges.tracker.retask.mockClear();
});
afterEach(() => stop());

const owners = (uri: string) => ranges.files!.ownersOf(uri).map((o) => [o.taskId, o.filePath]);

describe('commentRangesModule', () => {
  it("gives a file to the tasks whose folder holds it most closely: a worktree's to its tasks, not the main checkout's", () => {
    expect(owners('file:///repo/.claude/worktrees/wt/src/a.ts')).toEqual([
      ['wt', 'src/a.ts'],
      ['twin', 'src/a.ts'],
    ]);
    expect(owners('file:///repo/src/a.ts')).toEqual([['main', 'src/a.ts']]);
    expect(owners('file:///elsewhere/a.ts')).toEqual([]);
  });

  it("tells the trackers only when an active task's folder changes, not when another field does", () => {
    const [main, wt, twin, old] = useProjects.getState().tasksByProject.p!;
    tasksAre({ ...main!, favorite: true }, { ...wt!, name: 'Renamed' }, twin!, old!);
    expect(ranges.tracker.retask).not.toHaveBeenCalled();

    tasksAre(main!, { ...wt!, path: '/repo/.claude/worktrees/moved' }, twin!, old!);
    expect(ranges.tracker.retask).toHaveBeenCalledTimes(1);
    expect(owners('file:///repo/.claude/worktrees/moved/a.ts')).toEqual([['wt', 'a.ts']]);

    tasksAre(main!, { ...wt!, path: '/repo/.claude/worktrees/moved', archivedAt: 'now' }, twin!);
    expect(ranges.tracker.retask).toHaveBeenCalledTimes(2);
    expect(owners('file:///repo/.claude/worktrees/moved/a.ts')).toEqual([
      ['main', '.claude/worktrees/moved/a.ts'],
    ]);
  });
});
