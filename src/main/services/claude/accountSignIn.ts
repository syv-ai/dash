import * as os from 'os';
import type { AccountSignIn } from '@shared/accounts';
import { readSignIn } from '@main/claudeContract/cliSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { IpcError } from '@main/utils/errors';
import { runAuthStatus } from './authStatus';
import type { ClaudeHome } from './claudePaths';

/**
 * Who is signed in to `home`, as Claude Code says it, for Settings to show:
 * never kept, logged or sent. Asked in the home folder, where no project's
 * settings have a say in the sign-in.
 */
export async function readAccountSignIn(home: ClaudeHome): Promise<AccountSignIn> {
  const stdout = await runAuthStatus(os.homedir(), { ...process.env, ...home.env() });
  if (stdout === null) {
    throw new IpcError('Claude Code did not say who is signed in.', 'UNAVAILABLE');
  }
  const { signIn, findings } = readSignIn(stdout);
  reportFindings('auth-status', findings, claudeVersionFor());
  if (!signIn) throw new IpcError('Claude Code did not say who is signed in.', 'UNAVAILABLE');
  return signIn;
}
