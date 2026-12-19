import type { TokenStatsRollup } from '../../tokenStats';
import { invoke, returns, type DomainContract } from './define';

export const tokenStatsContract = {
  /** The token-stat rollup across every task. */
  'tokenStats:getGlobal': invoke([], returns<TokenStatsRollup>()),
} satisfies DomainContract<'tokenStats'>;
