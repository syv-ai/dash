import type { LevelScope } from '@shared/leveledSettings';
import { request, toast } from '@renderer/platform';

/**
 * Set the Claude account a task, a project or the app starts on; null leaves
 * it to the wider levels. False when main refused, which has been said.
 */
export async function setAccount(scope: LevelScope, accountId: string | null): Promise<boolean> {
  try {
    await request('levels:set', { key: 'account', scope, value: accountId });
    return true;
  } catch (err) {
    toast.failure('The account was not changed', err);
    return false;
  }
}
