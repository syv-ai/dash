import { describe, expect, it } from 'vitest';
import type { BranchInfo } from '@shared/types';
import { initialTaskForm, setField, taskFormReducer, type TaskForm } from '../taskForm';

const branch = (name: string): BranchInfo => ({
  name,
  ref: name,
  shortHash: '',
  relativeDate: '',
  checkedOut: false,
});

const form = (over: Partial<TaskForm> = {}): TaskForm => ({
  ...initialTaskForm({
    defaults: null,
    worktree: false,
    permissionMode: 'default',
    model: 'default',
  }),
  ...over,
});

describe('initialTaskForm', () => {
  it("takes the dialog's defaults over the settings'", () => {
    const opened = initialTaskForm({
      defaults: {
        useWorktree: true,
        permissionMode: 'acceptEdits',
        contextPrompt: 'go',
        addDirs: ['/a'],
      },
      worktree: false,
      permissionMode: 'default',
      model: 'default',
    });
    expect(opened).toMatchObject({
      useWorktree: true,
      permissionMode: 'acceptEdits',
      contextPrompt: 'go',
      addDirs: ['/a'],
      pushRemote: true,
    });
  });
});

describe('taskFormReducer', () => {
  it('a branch picked starts on the local branch', () => {
    const next = taskFormReducer(form({ updateFromRemote: true }), {
      type: 'pickBranch',
      branch: branch('main'),
    });
    expect(next).toMatchObject({ chosenBranch: branch('main'), updateFromRemote: false });
  });

  it('a pruned pick is forgotten and leaves the rest alone', () => {
    const next = taskFormReducer(form({ chosenBranch: branch('gone'), updateFromRemote: true }), {
      type: 'pickBranch',
      branch: null,
    });
    expect(next).toMatchObject({ chosenBranch: null, updateFromRemote: true });
  });

  it("a PR's head is listed first once, picked in a worktree, and names an unnamed task", () => {
    const pr = { type: 'prPrepared', branch: branch('pr-7'), title: 'Fix the thing' } as const;
    const once = taskFormReducer(form({ prBranches: [branch('pr-3')] }), pr);
    expect(once).toMatchObject({
      useWorktree: true,
      chosenBranch: branch('pr-7'),
      name: 'Fix the thing',
      prBranches: [branch('pr-7'), branch('pr-3')],
    });
    const twice = taskFormReducer(taskFormReducer(once, setField('name', 'Mine')), pr);
    expect(twice.prBranches).toHaveLength(2);
    expect(twice.name).toBe('Mine');
  });

  it("names the task after the PR's title cut to the name's limit", () => {
    const next = taskFormReducer(form(), {
      type: 'prPrepared',
      branch: branch('pr-1'),
      title: 'x'.repeat(80),
    });
    expect(next.name).toHaveLength(60);
  });

  it('sets a plain field as it is', () => {
    expect(taskFormReducer(form(), setField('effort', 'high')).effort).toBe('high');
  });
});
