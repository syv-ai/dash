/**
 * What the task dialogs and menus read from main, keyed by what they show it
 * for. Each is read again when a caller mounts (a dialog or menu opens),
 * showing the same key's last value meanwhile, never another key's.
 */
import type { AgentDefinition, SlashCommand } from '@shared/slashCommands';
import type { BranchInfo } from '@shared/git';
import type { BypassAvailability } from '@shared/types';
import type { SecretStorage } from '@shared/taskEnv';
import type { PullRequest } from '@shared/pr';
import { createResource, ipc, unwrap, useResource } from '@renderer/platform';

/** Whether Claude Code's settings let a session in a folder (the key) skip permissions. */
export const bypassAvailability = createResource<string, BypassAvailability>({
  name: 'bypassAvailability',
  key: (cwd) => cwd,
  fetch: async (cwd) => unwrap(await ipc().getBypassAvailability(cwd)),
  staleMs: 0,
});

/**
 * Bypass availability for a session in `cwd` (a task's checkout, or the
 * project a new task starts in), read when the caller mounts (a menu opens);
 * null until known, and never another folder's.
 */
export function useBypassAvailability(cwd: string | undefined): BypassAvailability | null {
  return useResource(bypassAvailability, cwd ?? null).data ?? null;
}

/** How this run keeps a task's env values. One key; it doesn't change while Dash runs. */
export const secretStorage = createResource<'app', SecretStorage>({
  name: 'secretStorage',
  key: () => 'app',
  fetch: async () => unwrap(await ipc().secretStorage()),
});

/** Whether a task's branch is on `origin`, so deleting the task can offer to delete it there. */
export const remoteBranch = createResource<{ cwd: string; branch: string }, boolean>({
  name: 'remoteBranch',
  key: ({ cwd, branch }) => `${cwd}\0${branch}`,
  fetch: async (args) => unwrap(await ipc().gitRemoteBranchExists(args)) === true,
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
  fetch: async (args) => unwrap(await ipc().agentsList(args)),
  staleMs: 0,
});

/** A project's slash commands and skills, for the context prompt's `/` completion. */
export const slashCommands = createResource<string, SlashCommand[]>({
  name: 'slashCommands',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) => unwrap(await ipc().slashCommandsList({ projectPath })),
  staleMs: 0,
});

/** A project's branches, for New task's branch picker. */
export const branchList = createResource<string, BranchInfo[]>({
  name: 'branchList',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) => unwrap(await ipc().gitListBranches(projectPath)),
  staleMs: 0,
});

/** A project's open PRs, for New task's Pull requests tab. */
export const openPrs = createResource<{ projectId: string; cwd: string }, PullRequest[]>({
  name: 'openPrs',
  key: ({ projectId, cwd }) => `${projectId}\0${cwd}`,
  fetch: async (args) => unwrap(await ipc().prListOpen(args)),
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
  /** That branch is checked out somewhere already. */
  checkedOut: boolean;
}

/** Fetch a PR's head into a local branch, for a task on it. */
export async function preparePrBranch({ projectId, cwd, pr }: PrSource): Promise<PreparedPr> {
  return unwrap(
    await ipc().prPrepareBranch({ projectId, cwd, number: pr.number, headRefName: pr.headRefName }),
  );
}
