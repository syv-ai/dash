import { handle } from './handle';
import { tokenStatsService } from '@main/services/claude';

export function registerTokenStatsIpc(): void {
  handle('tokenStats:getGlobal', () => ({
    success: true,
    data: tokenStatsService.getGlobalStats(),
  }));
}
