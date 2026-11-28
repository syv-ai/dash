import { handle } from './handle';
import { z } from 'zod';
import { parseArgs, errorResponse } from './validate';
import { tokenStatsService } from '@main/services/claude';

export function registerTokenStatsIpc(): void {
  handle('tokenStats:getProject', (_event, projectId: string) => {
    try {
      parseArgs('tokenStats:getProject', z.string(), projectId);
      return { success: true, data: tokenStatsService.getProjectStats(projectId) };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle('tokenStats:getGlobal', () => {
    try {
      return { success: true, data: tokenStatsService.getGlobalStats() };
    } catch (error) {
      return errorResponse(error);
    }
  });
}
