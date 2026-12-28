import { usageContract } from '@shared/ipc/contracts';
import { usagePeriods } from '@main/services/claude';
import { readUsageHistory } from '@main/services/usage';
import { implement } from './implement';
import { knownHome } from './known';

export function registerUsageIpc(): void {
  implement(usageContract, {
    'usage:readHistory': (_event, { accountId }) => readUsageHistory(knownHome(accountId)),
    'usage:readDrivers': (_event, { accountId }) => usagePeriods(knownHome(accountId)),
  });
}
