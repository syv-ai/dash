import { handle } from './handle';
import { z } from 'zod';
import { GithubService } from '@main/services/forge';

export function registerGithubIpc(): void {
  handle('github:checkAvailable', async () => ({
    success: true,
    data: await GithubService.checkAvailableAfresh(),
  }));

  handle('github:searchIssues', [z.string(), z.string()], async (_event, cwd, query) => {
    const issues = await GithubService.searchIssues(cwd, query);
    return { success: true, data: issues };
  });
}
