import { handle } from './handle';
import { z } from 'zod';
import { GithubService } from '@main/services/forge';

export function registerGithubIpc(): void {
  handle('github:check-available', async () => ({
    success: true,
    data: await GithubService.checkAvailableAfresh(),
  }));

  handle('github:search-issues', [z.string(), z.string()], async (_event, cwd, query) => {
    const issues = await GithubService.searchIssues(cwd, query);
    return { success: true, data: issues };
  });
}
