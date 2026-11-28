import { describe, it, expect } from 'vitest';
import { prTargetOf } from '../prDetectionTargets';
import type { Project, Task } from '@shared/types';

function project(p: Partial<Project> = {}): Project {
  return {
    id: 'proj1',
    name: 'Proj',
    path: '/repo',
    isGitRepo: true,
    gitRemote: 'https://github.com/acme/repo.git',
    gitBranch: 'main',
    baseRef: 'main',
    archivedAt: null,
    createdAt: '',
    updatedAt: '',
    ...p,
  };
}

function task(p: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'proj1',
    name: 'Task',
    branch: 'feature/x',
    path: '/repo/../worktrees/task',
    status: 'idle',
    useWorktree: true,
    permissionMode: 'default',
    model: 'default',
    branchCreatedByDash: true,
    linkedItems: null,
    contextPrompt: null,
    archivedAt: null,
    sortOrder: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    tokensBackfilledAt: null,
    createdAt: '',
    updatedAt: '',
    ...p,
  } as Task;
}

describe('prTargetOf', () => {
  it('names the task with its project, for main to pick the forge, and the default branch to compare', () => {
    expect(prTargetOf(project(), task({ id: 'a', branch: 'feature/a' }))).toEqual({
      taskId: 'a',
      cwd: '/repo/../worktrees/task',
      defaultBranch: 'main',
      projectId: 'proj1',
    });
  });

  it("looks a task up whatever branch was recorded: main reads the checkout's live branch", () => {
    const develop = project({ baseRef: 'develop' });
    for (const branch of ['develop', 'feature/b', '']) {
      expect(prTargetOf(develop, task({ branch }))?.defaultBranch).toBe('develop');
    }
  });

  it('falls back to gitBranch then "main" for the default branch', () => {
    expect(prTargetOf(project({ baseRef: null, gitBranch: 'trunk' }), task())?.defaultBranch).toBe(
      'trunk',
    );
    expect(prTargetOf(project({ baseRef: null, gitBranch: null }), task())?.defaultBranch).toBe(
      'main',
    );
  });

  it("looks up none of a plain folder's tasks, nor a task or project that is gone", () => {
    expect(prTargetOf(project({ isGitRepo: false }), task())).toBeNull();
    expect(prTargetOf(undefined, task())).toBeNull();
    expect(prTargetOf(project(), undefined)).toBeNull();
  });

  it('falls back to the project path when the task has no path', () => {
    expect(prTargetOf(project(), task({ id: 'a', path: '' }))?.cwd).toBe('/repo');
  });
});
