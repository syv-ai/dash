import type { IpcResponse, TokenStatsRollup } from '../../types';
import type { Invoke } from '../contract';

/** Token-stat rollups. */
export interface TokenStatsInvoke {
  'tokenStats:getProject': Invoke<
    'getProjectTokenStats',
    [projectId: string],
    IpcResponse<TokenStatsRollup>
  >;
  'tokenStats:getGlobal': Invoke<'getGlobalTokenStats', [], IpcResponse<TokenStatsRollup>>;
}
