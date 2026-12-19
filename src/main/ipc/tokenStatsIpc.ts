import { tokenStatsContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { tokenStatsService } from '@main/services/claude';

export function registerTokenStatsIpc(): void {
  implement(tokenStatsContract, {
    'tokenStats:getGlobal': () => tokenStatsService.getGlobalStats(),
  });
}
