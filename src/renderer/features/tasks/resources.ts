/**
 * What the task dialogs and menus read from main, keyed by what they show it
 * for. Each is read again when a caller mounts (a dialog or menu opens),
 * showing the same key's last value meanwhile, never another key's.
 */
import type { AgentDefinition, SlashCommand } from '@shared/slashCommands';
import type { BranchInfo, BypassAvailability, IpcResponse, PullRequest } from '@shared/types';
import { createResource, ipc, unwrap } from '@renderer/platform';

/** A response's data, or a thrown `Error` with its message (`fallback` when it has none). */
function dataOr<T>(resp: IpcResponse<T>, fallback: string): T {
  if (!resp.success || resp.data == null) throw new Error(resp.error || fallback);
  return resp.data;
}

/** A fetch's failure as the dialogs print it. */
export function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether Claude Code's settings let a session in a folder (the key) skip permissions. */
export const bypassAvailability = createResource<string, BypassAvailability>({
  name: 'bypassAvailability',
  key: (cwd) => cwd,
  fetch: async (cwd) => unwrap(await ipc().getBypassAvailability(cwd)),
  staleMs: 0,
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
  fetch: async (args) => unwrap(await ipc().agentsList(args)) ?? [],
  staleMs: 0,
});

/** A project's slash commands and skills, for the context prompt's `/` completion. */
export const slashCommands = createResource<string, SlashCommand[]>({
  name: 'slashCommands',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) => unwrap(await ipc().slashCommandsList({ projectPath })) ?? [],
  staleMs: 0,
});

/** A project's branches, for New task's branch picker. */
export const branchList = createResource<string, BranchInfo[]>({
  name: 'branchList',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) =>
    dataOr(await ipc().gitListBranches(projectPath), 'Failed to load branches'),
  staleMs: 0,
});

/** A project's open PRs, for New task's Pull requests tab. */
export const openPrs = createResource<{ projectId: string; cwd: string }, PullRequest[]>({
  name: 'openPrs',
  key: ({ projectId, cwd }) => `${projectId}\0${cwd}`,
  fetch: async (args) => dataOr(await ipc().prListOpen(args), 'Failed to load pull requests'),
  staleMs: 0,
});

export interface PrPick {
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
export async function preparePrBranch({ projectId, cwd, pr }: PrPick): Promise<PreparedPr> {
  const resp = await ipc().prPrepareBranch({
    projectId,
    cwd,
    number: pr.number,
    headRefName: pr.headRefName,
  });
  return dataOr(resp, 'Failed to prepare PR branch');
}

/**
 * The PR a New task dialog opens on, prepared once per opening (`opening`
 * tells two openings apart): its subscription is what starts it.
 */
export const openingPr = createResource<PrPick & { opening: number }, PreparedPr>({
  name: 'openingPr',
  key: ({ projectId, cwd, pr, opening }) => `${opening}\0${projectId}\0${cwd}\0${pr.number}`,
  fetch: (pick) => preparePrBranch(pick),
});

let openings = 0;
/** A new opening's number, for `openingPr`'s key. */
export const nextOpening = (): number => ++openings;
