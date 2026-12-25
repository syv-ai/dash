import { createHash } from 'crypto';
import * as fs from 'fs';
import { caught } from '@shared/caught';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkClaudeState } from '@main/claudeContract/internalSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { claudeStateFile } from './claudePaths';

/**
 * A key for the account Dash's sessions run on; null when Claude Code's state
 * file can't be read just now. No hook or statusLine names the account, so it is
 * the login of the config folder every session shares, a `/login` as another
 * account included; a folder with none on record stands for itself (a token from
 * the environment). An account in two organizations has the limits of each, so
 * both ids count. Hashed, so that no id is kept on disk.
 */
export async function claudeAccount(): Promise<string | null> {
  const file = claudeStateFile();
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
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
