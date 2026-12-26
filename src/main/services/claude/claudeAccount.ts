import { createHash } from 'crypto';
import * as fs from 'fs';
import { caught } from '@shared/caught';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkClaudeState } from '@main/claudeContract/internalSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import type { ClaudeHome } from './claudePaths';

export interface ClaudeAccount {
  /** Stands for the account: a hash, so that no id is kept on disk. */
  key: string;
  /** The usage tier it is on, as Claude Code names it; null when it doesn't say. */
  plan: string | null;
}

/**
 * The account `home`'s sessions run on; null when its state file can't be read
 * just now. No hook or statusLine names the account, so it is the login of the
 * config folder those sessions share, a `/login` as another account included;
 * a folder with none on record stands for itself (a token from the
 * environment). An account in two organizations has the limits of each, so both
 * ids count.
 */
export async function claudeAccount(home: ClaudeHome): Promise<ClaudeAccount | null> {
  const file = home.stateFile();
  let state: unknown;
  try {
    state = JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (err) {
    caught('claudeAccount.read', err);
    return null;
  }
  reportFindings('claude-state', checkClaudeState(state), claudeVersionFor());
  const login = (state as { oauthAccount?: Record<string, unknown> | null } | null)?.oauthAccount;
  const parts = login?.accountUuid ? [login.accountUuid, login.organizationUuid] : [file];
  // The person's own tier, on a plan that has one per seat, goes before the organization's.
  const plan = login?.userRateLimitTier ?? login?.organizationRateLimitTier;
  return {
    key: createHash('sha256').update(JSON.stringify(parts)).digest('hex'),
    plan: typeof plan === 'string' ? plan : null,
  };
}
