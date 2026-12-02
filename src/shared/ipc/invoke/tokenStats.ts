import type { IpcResponse } from '../../ipcResponse';
import type { TokenStatsRollup } from '../../tokenStats';
import type { Invoke } from '../contract';

/** The token-stat rollup across every task. */
export interface TokenStatsInvoke {
  'tokenStats:getGlobal': Invoke<'getGlobalTokenStats', [], IpcResponse<TokenStatsRollup>>;
}
