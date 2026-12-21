import { prContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import {
  prContextFor,
  prContextForProject,
  UnsupportedForgeError,
  loadPrDetails,
  appLinkedPrs,
  appUnlinkPr,
  prsForTask,
  writeCiReport,
} from '@main/services/review';
import { getCheckedOutBranches } from '@main/services/git';
import { declaredDefaultBranch } from '@main/services/projects';
import { knownProject } from './known';

/** A project's PRs on GitHub or Azure DevOps: listing them, and starting or fixing a task on one. */
export function registerPrIpc(): void {
  implement(prContract, {
    'pr:forCheckout': async (_e, args) => {
      try {
        const project = knownProject({ id: args.projectId });
        const defaultBranch = (await declaredDefaultBranch(project.path))?.name ?? null;
        const forge = () => prContextFor(args.projectId, args.cwd);
        const linked = args.taskId ? appLinkedPrs(args.taskId) : [];
        return await prsForTask(args.cwd, defaultBranch, linked, forge);
      } catch (err) {
        // A forge Dash has no provider for has no PRs to show, rather than a failed lookup.
        if (err instanceof UnsupportedForgeError) return [];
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
      // The head may already be checked out (a prior task on this PR). The
      // modal blocks a worktree-existing checkout on it, same as any branch.
      const checkedOut = (await getCheckedOutBranches(args.cwd)).has(branch);
      return { branch, checkedOut };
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
