import { handle } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { tokenStatsService } from '@main/services/claude';

export function registerTokenStatsIpc(): void {
  handle('tokenStats:getProject', [z.string()], (_event, projectId) => {
    return { success: true, data: tokenStatsService.getProjectStats(projectId) };
  });

  handle('tokenStats:getGlobal', () => {
    try {
      return { success: true, data: tokenStatsService.getGlobalStats() };
    } catch (error) {
      return errorResponse(error);
    }
  });
}
