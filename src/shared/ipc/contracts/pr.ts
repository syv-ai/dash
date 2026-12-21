import { z } from 'zod';
import type { PrDetails, PullRequest, PullRequestInfo, RelevantPr } from '../../pr';
import { invoke, returns, type DomainContract } from './define';
import { projectCheckoutShape } from './schemas';

const checkout = z.object(projectCheckoutShape);

/** A project's PRs on its forge (GitHub or Azure DevOps): listing them, and starting or fixing a task on one. */
export const prContract = {
  /** The PRs from the branch checked out at `cwd`, newest first, current ones
   *  flagged (none on the project's default branch), then those linked to
   *  task `taskId` that aren't among them, flagged `linked`. */
  'pr:forCheckout': invoke(
    [z.object({ ...projectCheckoutShape, taskId: z.string().optional() })],
    returns<PullRequestInfo[]>(),
  ),
  /** The repo's open PRs, newest first, to start a task on. */
  'pr:listOpen': invoke([checkout], returns<PullRequest[]>()),
  /** Fetch PR `number`'s head into a local branch for a worktree. */
  'pr:prepareBranch': invoke(
    [z.object({ ...projectCheckoutShape, number: z.number(), headRefName: z.string().min(1) })],
    returns<{ branch: string; checkedOut: boolean }>(),
  ),
  /**
   * "Fix CI": write PR `number`'s failed checks to a Markdown file in the
   * checkout at `cwd`; the prompt pointing at it, or null when none failed.
   */
  'pr:writeCiReport': invoke(
    [
      z.object({
        ...projectCheckoutShape,
        number: z.number(),
        url: z.string(),
        headSha: z.string().optional(),
      }),
    ],
    returns<{ prompt: string; file: string } | null>(),
  ),
  /** All the project's open PRs, newest first, with where you stand on each
   *  and the issues each closes; null on a forge Dash has no provider for. */
  'pr:listProject': invoke([z.object({ projectId: z.string() })], returns<RelevantPr[] | null>()),
  /** PR `number` of the project as its forge tells it, with no git call:
   *  its review without the git-derived fields (see `PrDetails`). */
  'pr:details': invoke(
    [z.object({ projectId: z.string(), number: z.number() })],
    returns<PrDetails>(),
  ),
  /** Unlink PR `number` from task `taskId` (see `pr:forCheckout`). */
  'pr:unlink': invoke([
    z.object({ taskId: z.string(), provider: z.enum(['github', 'ado']), number: z.number() }),
  ]),
} satisfies DomainContract<'pr'>;
