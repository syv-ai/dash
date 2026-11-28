import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { GithubService } from '@main/services/forge';

export function registerGithubIpc(): void {
  handle('github:check-available', async () => {
    try {
      const available = await GithubService.isAvailable();
      return { success: true, data: available };
    } catch (err) {
      return errorResponse(err);
    }
  });

  handle(
    'github:search-issues',
    [z.looseObject({ cwd: z.string(), query: z.string() })],
    async (_event, args) => {
      const issues = await GithubService.searchIssues(args.cwd, args.query);
      return { success: true, data: issues };
    },
  );

  handle(
    'github:get-issue',
    [z.looseObject({ cwd: z.string(), number: z.number() })],
    async (_event, args) => {
      const issue = await GithubService.getIssue(args.cwd, args.number);
      return { success: true, data: issue };
    },
  );

  handle(
    'github:post-branch-comment',
    [z.looseObject({ cwd: z.string(), issueNumber: z.number(), branch: z.string() })],
    async (_event, args) => {
      await GithubService.postBranchComment(args.cwd, args.issueNumber, args.branch);
      return { success: true };
    },
  );
}
