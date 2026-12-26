import type { AzureDevOpsWorkItem } from '@shared/ado';
import type { BranchInfo } from '@shared/git';
import type { GithubIssue } from '@shared/github';
import type { PermissionMode, TaskModel } from '@shared/types';
import type { TaskEffort } from '@shared/effort';
import type { TaskModalDefaults } from '@renderer/state/ui';

/** New task's form: what the person has picked or typed so far. */
export interface TaskForm {
  name: string;
  useWorktree: boolean;
  createNewBranch: boolean;
  pushRemote: boolean;
  /** Fast-forward a branch behind its upstream before creating the task. */
  updateFromRemote: boolean;
  /** The branch picked from the list; null while the shown default stands. */
  chosenBranch: BranchInfo | null;
  /** PR heads fetched from the picker, listed first. */
  prBranches: BranchInfo[];
  permissionMode: PermissionMode;
  model: TaskModel;
  effort: TaskEffort | null;
  agent: string | null;
  /** The main task it goes under; null for the top level. */
  mainTaskId: string | null;
  /** Start from the main task's branch, not the project's base; nothing without a main task. */
  fromMainBranch: boolean;
  /** Start with a copy of the main task's conversation; nothing without a main task. */
  copyConversation: boolean;
  /** The Claude account it runs on, its own; null for the one it inherits. */
  account: string | null;
  contextPrompt: string;
  dashAccess: boolean;
  extraArgs: string;
  addDirs: string[];
  issues: GithubIssue[];
  workItems: AzureDevOpsWorkItem[];
}

/** The fields a control sets as it is, with no rule tied to the change. */
export type TaskFormField = Exclude<keyof TaskForm, 'chosenBranch' | 'prBranches'>;

export type TaskFormAction =
  | { [K in TaskFormField]: { type: 'set'; field: K; value: TaskForm[K] } }[TaskFormField]
  /** A branch picked, or null when the fetch pruned it (forgotten, so a later
   *  list naming it again doesn't jump back). A new pick starts on the local branch. */
  | { type: 'pickBranch'; branch: BranchInfo | null }
  /** A PR's head fetched to a local branch: picked, in a worktree, and the
   *  task named after the PR unless already named. */
  | { type: 'prPrepared'; branch: BranchInfo; title: string }
  /** The folder became a git repository: a task there gets a worktree. */
  | { type: 'gitInitialized' };

/** Set one plain field. */
export function setField<K extends TaskFormField>(field: K, value: TaskForm[K]): TaskFormAction {
  // TypeScript can't tie the generic key to its member of the union.
  return { type: 'set', field, value } as TaskFormAction;
}

/** The form as New task opens: the caller's defaults, else the settings'. */
export function initialTaskForm({
  defaults,
  worktree,
  permissionMode,
  model,
  mainTaskId = null,
}: {
  defaults: TaskModalDefaults | null | undefined;
  /** A worktree unless the defaults say otherwise. */
  worktree: boolean;
  permissionMode: PermissionMode;
  model: TaskModel;
  mainTaskId?: string | null;
}): TaskForm {
  return {
    name: '',
    useWorktree: defaults?.useWorktree ?? worktree,
    createNewBranch: false,
    pushRemote: true,
    updateFromRemote: false,
    chosenBranch: null,
    prBranches: [],
    permissionMode: defaults?.permissionMode ?? permissionMode,
    model,
    effort: null,
    agent: null,
    mainTaskId,
    fromMainBranch: false,
    copyConversation: false,
    account: null,
    contextPrompt: defaults?.contextPrompt ?? '',
    dashAccess: defaults?.dashAccess ?? false,
    extraArgs: defaults?.extraArgs ?? '',
    addDirs: defaults?.addDirs ?? [],
    issues: [],
    workItems: [],
  };
}

/** The longest task name the form takes. */
export const TASK_NAME_MAX = 60;

export function taskFormReducer(form: TaskForm, action: TaskFormAction): TaskForm {
  switch (action.type) {
    case 'set':
      return { ...form, [action.field]: action.value };
    case 'pickBranch':
      return action.branch
        ? { ...form, chosenBranch: action.branch, updateFromRemote: false }
        : { ...form, chosenBranch: null };
    case 'prPrepared': {
      const { branch, title } = action;
      const listed = form.prBranches.some((b) => b.name === branch.name);
      return {
        ...form,
        useWorktree: true,
        prBranches: listed ? form.prBranches : [branch, ...form.prBranches],
        chosenBranch: branch,
        updateFromRemote: false,
        name: form.name.trim() ? form.name : title.slice(0, TASK_NAME_MAX),
      };
    }
    case 'gitInitialized':
      return { ...form, useWorktree: true };
  }
}
