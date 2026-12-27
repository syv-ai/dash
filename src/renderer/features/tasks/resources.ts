/**
 * What the task dialogs and menus read from main, keyed by what they show it
 * for. Each is read again when a caller mounts (a dialog or menu opens),
 * showing the same key's last value meanwhile, never another key's.
 */
import type { LevelPlace } from '@shared/leveledSettings';
import type { AgentDefinition, SlashCommand } from '@shared/slashCommands';
import type { BranchInfo } from '@shared/git';
import type { BypassAvailability } from '@shared/types';
import type { SecretStorage } from '@shared/taskEnv';
import type { PullRequest } from '@shared/pr';
import { createResource, request, useResource } from '@renderer/platform';

/** Whose session is asked about: a task's, or a new one's in a project. */
type SessionOf = { taskId: string } | { projectPath: string; account?: string };

/** Whether Claude Code's settings let that session skip permissions. */
export const bypassAvailability = createResource<SessionOf, BypassAvailability>({
  name: 'bypassAvailability',
  key: (of) => JSON.stringify(of),
  fetch: (of) => request('claude:bypassAvailability', of),
  staleMs: 0,
});

/**
 * Bypass availability for a session, read when the caller mounts (a menu
 * opens); null until known, and never another's.
 */
export function useBypassAvailability(of: SessionOf | null): BypassAvailability | null {
  return useResource(bypassAvailability, of).data ?? null;
}

/** The key (`levelReading`) of the account a new task inherits where it would go. */
export function newTaskAccount(
  projectId: string | undefined,
  mainTaskId: string | null = null,
): { key: 'account'; place: LevelPlace } {
  return {
    key: 'account',
    place: projectId ? { scope: 'newTask', projectId, mainTaskId } : { scope: 'app' },
  };
}

/** How this run keeps a task's env values. One key; it doesn't change while Dash runs. */
export const secretStorage = createResource<'app', SecretStorage>({
  name: 'secretStorage',
  key: () => 'app',
  fetch: () => request('app:secretStorage'),
});

/** Whether a task's branch is on `origin`, so deleting the task can offer to delete it there. */
export const remoteBranch = createResource<{ cwd: string; branch: string }, boolean>({
  name: 'remoteBranch',
  key: ({ cwd, branch }) => `${cwd}\0${branch}`,
  fetch: (args) => request('git:remoteBranchExists', args),
  staleMs: 0,
});

/**
 * The custom agents a session in `projectPath` can run as, the plugins of
 * `extraArgs`' `--plugin-dir` folders included.
 */
export const customAgents = createResource<
  { projectPath: string; extraArgs?: string },
  AgentDefinition[]
>({
  name: 'customAgents',
  key: ({ projectPath, extraArgs }) => `${projectPath}\0${extraArgs ?? ''}`,
  fetch: (args) => request('claude:listAgents', args),
  staleMs: 0,
});

/** A project's slash commands and skills, for the context prompt's `/` completion. */
export const slashCommands = createResource<string, SlashCommand[]>({
  name: 'slashCommands',
  key: (projectPath) => projectPath,
  fetch: (projectPath) => request('claude:listSlashCommands', { projectPath }),
  staleMs: 0,
});

/** A project's branches, for New task's branch picker. */
export const branchList = createResource<string, BranchInfo[]>({
  name: 'branchList',
  key: (projectPath) => projectPath,
  fetch: (projectPath) => request('git:listBranches', projectPath),
  staleMs: 0,
});

/** A project's open PRs, for New task's Pull requests tab. */
export const openPrs = createResource<{ projectId: string; cwd: string }, PullRequest[]>({
  name: 'openPrs',
  key: ({ projectId, cwd }) => `${projectId}\0${cwd}`,
  fetch: (args) => request('pr:listOpen', args),
  staleMs: 0,
});

export interface PrSource {
  projectId: string;
  cwd: string;
  pr: PullRequest;
}

export interface PreparedPr {
  /** The local branch the PR's head was fetched into. */
  branch: string;
  /** A worktree has that branch already. */
  checkedOut: boolean;
}

/** Fetch a PR's head into a local branch, for a task on it. */
export function preparePrBranch({ projectId, cwd, pr }: PrSource): Promise<PreparedPr> {
  return request('pr:prepareBranch', {
    projectId,
    cwd,
    number: pr.number,
    headRefName: pr.headRefName,
  });
}

/** What `taskInvocation` builds a command from: the drafts it shows, and the
 *  saved settings it was read for, so a change to them reads it again. */
interface InvocationKey {
  taskId: string;
  /** The extra arguments as drafted; null for none. */
  extraArgs: string | null;
  /** The appended system prompt as drafted; '' for none. */
  appendSystemPrompt: string;
  /** The saved settings the command also takes, as one string. */
  saved: string;
}

/** The command a task's next start runs, as argv (`task:invocation`). */
export const taskInvocation = createResource<InvocationKey, string[]>({
  name: 'taskInvocation',
  key: (k) => JSON.stringify(k),
  fetch: ({ taskId, extraArgs, appendSystemPrompt }) =>
    request('task:invocation', { taskId, extraArgs, appendSystemPrompt }),
});
