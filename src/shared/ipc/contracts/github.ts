import { z } from 'zod';
import type { GithubIssue } from '../../github';
import { invoke, returns, type DomainContract } from './define';

/** GitHub issue search and linking (through the `gh` CLI); PRs go through `prReview`. */
export const githubContract = {
  'github:checkAvailable': invoke([], returns<boolean>()),
  /** Issues matching `query` (the second argument) in the repository checked out at `cwd` (the first). */
  'github:searchIssues': invoke([z.string(), z.string()], returns<GithubIssue[]>()),
} satisfies DomainContract<'github'>;
