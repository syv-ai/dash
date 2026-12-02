import { handle } from './handle';
import { z } from 'zod';
import { tokenStatsService } from '@main/services/claude';

export function registerTokenStatsIpc(): void {
  handle('tokenStats:getProject', [z.string()], (_event, projectId) => {
    return { success: true, data: tokenStatsService.getProjectStats(projectId) };
  });

  handle('tokenStats:getGlobal', () => ({
    success: true,
    data: tokenStatsService.getGlobalStats(),
  }));
}
