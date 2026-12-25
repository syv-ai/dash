/**
 * What the project dialogs read from main, keyed by what they show it for:
 * a reply for another project, path or opening lands under its own key.
 */
import { caught } from '@shared/caught';
import type { PathFacts } from '@shared/pathFacts';
import type { TabChoices } from '@shared/sidebarTabs';
import type { Task } from '@shared/types';
import type { LocalWorkspaceConfig, WorkspaceConfig } from '@shared/workspaceConfig';
import { createResource, ipc, request } from '@renderer/platform';

/** What a typed path is on disk, and the project it belongs to; read again each time it is typed. */
export const pathFacts = createResource<string, PathFacts>({
  name: 'pathFacts',
  key: (path) => path,
  fetch: (path) => request('project:inspectPath', path),
  staleMs: 0,
});

export interface ProjectSettingsLoad {
  /** `config.json` alone: saving writes it, so `config.local.json`'s overrides must not be read in. Null: none. */
  shared: WorkspaceConfig | null;
  /** The personal, local-only settings from `config.local.json`. */
  local: LocalWorkspaceConfig;
}

/**
 * A project's settings as Project settings opens on them. Keyed by the
 * opening too (`opening`, from `nextOpening`): each opening reads the files
 * afresh and seeds its drafts once, never from what an earlier one read. A
 * file main can't read fails the load: seeded with defaults instead, the
 * dialog would save them over it.
 */
export const projectSettings = createResource<
  { path: string; opening: number },
  ProjectSettingsLoad
>({
  name: 'projectSettings',
  key: ({ path, opening }) => `${opening}\0${path}`,
  fetch: async ({ path }) => {
    const [shared, local] = await Promise.all([
      request('workspaceConfig:read', path, { shared: true }),
      request('workspaceConfig:readLocal', path),
    ]);
    return { shared, local };
  },
});

/**
 * A project's own choice of sidebar tabs, by its path: its tasks' sidebars read
 * it, and a save in Project settings writes it through.
 */
export const projectSidebarTabs = createResource<string, TabChoices>({
  name: 'projectSidebarTabs',
  key: (path) => path,
  fetch: async (path) => (await request('workspaceConfig:readLocal', path)).sidebarTabs ?? {},
  // Read for every listed project at the start; one let go would show its hidden tabs for a moment.
  keep: Infinity,
});

let openings = 0;
/** A new opening's number, for `projectSettings`' key. */
export const nextOpening = (): number => ++openings;

type BranchTask = Pick<Task, 'id' | 'path' | 'branch'>;

/**
 * Which of a project's tasks have their branch on the remote, so deleting the
 * project can offer to delete them there. Read each time the dialog opens; a
 * lookup that fails leaves its task out.
 */
export const remoteBranchTasks = createResource<
  { projectId: string; tasks: readonly BranchTask[] },
  string[]
>({
  name: 'remoteBranchTasks',
  // Each task by everything its lookup reads: a renamed branch or moved worktree is another question.
  key: ({ projectId, tasks }) =>
    JSON.stringify([projectId, tasks.map((t) => [t.id, t.path, t.branch])]),
  fetch: async ({ tasks }) => {
    const found = await Promise.all(
      tasks.map((t) =>
        ipc()
          .invoke('git:remoteBranchExists', { cwd: t.path, branch: t.branch })
          .then((res) => (res.success && res.data ? t.id : null))
          .catch((err: unknown) => {
            caught('projects.remoteBranch', err);
            return null;
          }),
      ),
    );
    return found.filter((id): id is string => id !== null);
  },
  staleMs: 0,
});

/**
 * An archived project's tasks, which tasksByProject doesn't hold: the
 * delete dialog offers their worktree and branch cleanup. Read afresh as
 * each delete opens (`askDeleteProject`).
 */
export const archivedProjectTasks = createResource<string, Task[]>({
  name: 'archivedProjectTasks',
  key: (projectId) => projectId,
  fetch: (projectId) => request('task:list', projectId),
});
