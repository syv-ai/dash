/**
 * What the project dialogs read from main, keyed by what they show it for:
 * a reply for another project, path or opening lands under its own key.
 */
import type { PathFacts } from '@shared/pathFacts';
import type { Task } from '@shared/types';
import type { LocalTaskDefaults, WorkspaceConfig } from '@shared/workspaceConfig';
import { createResource, ipc, unwrap } from '@renderer/platform';
import { fetchProjectTasks } from '@renderer/state/projects';

/** What a typed path is on disk, and the project it belongs to; read again each time it is typed. */
export const pathFacts = createResource<string, PathFacts>({
  name: 'pathFacts',
  key: (path) => path,
  fetch: async (path) => unwrap(await ipc().projectInspectPath(path)),
  staleMs: 0,
});

export interface ProjectSettingsLoad {
  /** `config.json` alone: saving writes it, so `config.local.json`'s overrides must not be read in. Null: none, or unreadable. */
  shared: WorkspaceConfig | null;
  /** The personal, local-only defaults from `config.local.json`. */
  local: LocalTaskDefaults | undefined;
}

/**
 * A project's settings as Project settings opens on them. Keyed by the
 * opening too (`opening`, from `nextOpening`): each opening reads the files
 * afresh and seeds its drafts once, never from what an earlier one read.
 */
export const projectSettings = createResource<
  { path: string; opening: number },
  ProjectSettingsLoad
>({
  name: 'projectSettings',
  key: ({ path, opening }) => `${opening}\0${path}`,
  fetch: async ({ path }) => {
    const [shared, local] = await Promise.all([
      ipc().readWorkspaceConfig(path, { shared: true }),
      ipc().readLocalTaskDefaults(path),
    ]);
    return {
      shared: shared.success ? (shared.data ?? null) : null,
      local: local.success ? local.data : undefined,
    };
  },
});

let openings = 0;
/** A new opening's number, for `projectSettings`' key. */
export const nextOpening = (): number => ++openings;

export type BranchTask = Pick<Task, 'id' | 'path' | 'branch'>;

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
          .gitRemoteBranchExists({ cwd: t.path, branch: t.branch })
          .then((res) => (res.success && res.data ? t.id : null))
          .catch(() => null),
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
  fetch: (projectId) => fetchProjectTasks(projectId),
});
