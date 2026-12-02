import { handle } from './handle';
import { z } from 'zod';
import { GithubService } from '@main/services/forge';

export function registerGithubIpc(): void {
  handle('github:check-available', async () => ({
    success: true,
    data: await GithubService.checkAvailableAfresh(),
  }));

  handle(
    'github:search-issues',
    [z.looseObject({ cwd: z.string(), query: z.string() })],
    async (_event, args) => {
      const issues = await GithubService.searchIssues(args.cwd, args.query);
      return { success: true, data: issues };
    },
  );
}
