import type { IpcResponse, TokenStatsRollup } from '../../types';
import type { Direct } from '../contract';

/** Token-stat rollups. */
export interface TokenStatsInvoke {
  'tokenStats:getProject': Direct<
    'getProjectTokenStats',
    [projectId: string],
    IpcResponse<TokenStatsRollup>
  >;
  'tokenStats:getGlobal': Direct<'getGlobalTokenStats', [], IpcResponse<TokenStatsRollup>>;
}
