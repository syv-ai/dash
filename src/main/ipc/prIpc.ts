import { handle } from './handle';
import { z } from 'zod';
import { projectCheckoutShape } from '@shared/ipc/contracts';
import {
  prContextFor,
  prContextForProject,
  UnsupportedForgeError,
  loadPrDetails,
  prsForCheckout,
  writeCiReport,
} from '@main/services/review';
import { GitService } from '@main/services/git';
import { declaredDefaultBranch } from '@main/services/projects';
import { knownProject } from './known';

/** A project's PRs on GitHub or Azure DevOps: listing them, and starting or fixing a task on one. */
export function registerPrIpc(): void {
  /** The PRs from the branch checked out at `cwd` (see `prsForCheckout`). */
  handle('pr:forCheckout', [z.looseObject(projectCheckoutShape)], async (_e, args) => {
    try {
      const project = knownProject({ id: args.projectId });
      const defaultBranch = (await declaredDefaultBranch(project.path))?.name ?? null;
      const forge = () => prContextFor(args.projectId, args.cwd);
      return { success: true, data: await prsForCheckout(args.cwd, defaultBranch, forge) };
    } catch (err) {
      // A forge Dash has no provider for has no PRs to show, rather than a failed lookup.
      if (err instanceof UnsupportedForgeError) return { success: true, data: [] };
      throw err;
    }
  });

  /** The repo's open PRs, to start a task on. */
  handle('pr:listOpen', [z.looseObject(projectCheckoutShape)], async (_e, args) => {
    const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
    return { success: true, data: await adapter.listOpen(ctx) };
  });

  /** Fetch a PR's head into a local branch for a new task's worktree. */
  handle(
    'pr:prepareBranch',
    [
      z.looseObject({
        ...projectCheckoutShape,
        number: z.number(),
        headRefName: z.string().min(1),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const branch = await adapter.prepareBranch(ctx, args);
      // The head may already be checked out (a prior task on this PR). The
      // modal blocks a worktree-existing checkout on it, same as any branch.
      const checkedOut = (await GitService.getCheckedOutBranches(args.cwd)).has(branch);
      return { success: true, data: { branch, checkedOut } };
    },
  );

  /** "Fix CI": write the PR's failed checks to a file in the checkout (see `writeCiReport`). */
  handle(
    'pr:writeCiReport',
    [
      z.looseObject({
        ...projectCheckoutShape,
        number: z.number(),
        url: z.string(),
        headSha: z.string().optional(),
      }),
    ],
    async (_e, args) => {
      const { adapter, ctx } = prContextFor(args.projectId, args.cwd);
      const { number, url, headSha } = args;
      return { success: true, data: await writeCiReport(adapter, ctx, { number, url, headSha }) };
    },
  );

  /** All the project's open PRs, newest first, with where you stand on each; null
   *  on a forge Dash has no provider for. `pr:listOpen` lists less of each PR. */
  handle('pr:listProject', [z.looseObject({ projectId: z.string() })], async (_e, args) => {
    try {
      const { adapter, ctx } = prContextForProject(args.projectId);
      return { success: true, data: await adapter.list(ctx) };
    } catch (err) {
      if (err instanceof UnsupportedForgeError) return { success: true, data: null };
      throw err;
    }
  });

  /** PR `number` of the project as its forge tells it, with no git call
   *  (see `PrDetails`): the project's PR list expands a row into it. */
  handle(
    'pr:details',
    [z.looseObject({ projectId: z.string(), number: z.number() })],
    async (_e, args) => {
      const { adapter, ctx } = prContextForProject(args.projectId);
      return { success: true, data: await loadPrDetails(adapter, ctx, args.number) };
    },
  );
}
