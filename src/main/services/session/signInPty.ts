import * as os from 'os';
import type { WebContents } from 'electron';
import { signInPtyId } from '@shared/ptyIds';
import { findClaudePath, type ClaudeHome } from '@main/services/claude';
import { IpcError } from '@main/utils/errors';
import { startCommandPty } from './shellPty';

/**
 * Run Claude Code's own sign-in for the account of `home` in a PTY `owner`
 * shows. What is typed and printed there stays between the person and Claude
 * Code, which stores the sign-in in the account's folder (on macOS in a
 * keychain entry of that folder's).
 */
export async function startSignIn(
  home: ClaudeHome,
  pane: { cols: number; rows: number; owner: WebContents },
): Promise<void> {
  const claudePath = await findClaudePath();
  if (!claudePath) {
    throw new IpcError(
      'Claude CLI not found. Install with: npm install -g @anthropic-ai/claude-code',
      'UNSUPPORTED_CLI',
    );
  }
  const isWin = process.platform === 'win32';
  const args = ['auth', 'login'];
  await startCommandPty({
    ...pane,
    id: signInPtyId(home.id),
    kind: 'signIn',
    command: isWin ? 'cmd.exe' : claudePath,
    args: isWin ? ['/c', claudePath, ...args] : args,
    // Outside any project, whose settings could name another way to sign in.
    cwd: os.homedir(),
    env: home.env(),
  });
}
