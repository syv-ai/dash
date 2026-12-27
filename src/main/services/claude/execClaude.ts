import { execCli, type CliExecOptions } from '@main/utils/cliExec';
import { IpcError } from '@main/utils/errors';
import { findClaudePath } from './claudeCli';

/** Runs `claude` to its end and answers with what it printed. Rejects where it isn't installed. */
export async function execClaude(
  args: string[],
  opts: CliExecOptions,
): Promise<{ stdout: string; stderr: string }> {
  const claudePath = await findClaudePath();
  if (!claudePath) throw new IpcError('Claude Code is not installed', 'NOT_FOUND');
  return process.platform === 'win32'
    ? execCli('cmd.exe', ['/c', claudePath, ...args], opts)
    : execCli(claudePath, args, opts);
}
