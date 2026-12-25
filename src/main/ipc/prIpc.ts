import { prContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import {
  prContextFor,
  prContextForProject,
  loadPrDetails,
  appPrsForTask,
  appUnlinkPr,
  writeCiReport,
} from '@main/services/review';
import { UnsupportedForgeError } from '@main/services/forge';
import { worktreesHolding } from '@main/services/git';
import { declaredDefaultBranch } from '@main/services/projects';
import { knownProject } from './known';
import { caughtAs } from '@shared/caught';

/** A project's PRs on GitHub or Azure DevOps: listing them, and starting or fixing a task on one. */
export function registerPrIpc(): void {
  implement(prContract, {
    'pr:forCheckout': async (_e, args) => {
      try {
        const project = knownProject({ id: args.projectId });
        const defaultBranch = (await declaredDefaultBranch(project.path))?.name ?? null;
        return await appPrsForTask(args.taskId, args.projectId, args.cwd, defaultBranch);
      } catch (err) {
        // A forge Dash has no provider for has no PRs to show, rather than a failed lookup.
        if (err instanceof UnsupportedForgeError) return { prs: [], linked: [] };
        throw err;
      }
    },

    'pr:listOpen': (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      return adapter.listOpen(ctx);
    },

    'pr:prepareBranch': async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const branch = await adapter.prepareBranch(ctx, args);
      // Another worktree may already have the head (a prior task on this PR). The
      // modal blocks a worktree-existing checkout on it, same as any branch.
      const holders = await worktreesHolding(args.cwd, branch).catch(caughtAs('pr.holders', []));
      return { branch, checkedOut: holders.length > 0 };
    },

    /** "Fix CI" (see `writeCiReport`). */
    'pr:writeCiReport': (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const { number, url, headSha } = args;
      return writeCiReport(adapter, ctx, { number, url, headSha });
    },

    /** `pr:listOpen` lists less of each PR. */
    'pr:listProject': async (_e, args) => {
      try {
        const { adapter, ctx } = prContextForProject(args.projectId);
        return await adapter.list(ctx);
      } catch (err) {
        if (err instanceof UnsupportedForgeError) return null;
        throw err;
      }
    },

    'pr:unlink': (_e, { taskId, provider, number }) => {
      appUnlinkPr(taskId, { provider, number });
    },

    /** The project's PR list expands a row into it. */
    'pr:details': (_e, args) => {
      const { adapter, ctx } = prContextForProject(args.projectId);
      return loadPrDetails(adapter, ctx, args.number);
    },
  });
}
