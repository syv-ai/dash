import { exitCodeDrift } from '@main/claudeContract/cliSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { execCli, type CliExecError } from '@main/utils/cliExec';
import { findClaudePath } from './claudeCli';
import { CLI_PROBE_TIMEOUT_MS } from './cliDetection';

/**
 * What `claude auth status` prints in `cwd` under `env`; null when it couldn't
 * run. Exit 1 is "not signed in", with the same JSON. Never throws. The output
 * names the account: a caller takes the one thing it needs, and logs none.
 */
export async function runAuthStatus(
  cwd: string,
  env: Record<string, string | undefined>,
): Promise<string | null> {
  const claudePath = await findClaudePath();
  if (!claudePath) return null;
  const isWin = process.platform === 'win32';
  try {
    const { stdout } = await execCli(
      isWin ? 'cmd.exe' : claudePath,
      isWin ? ['/c', claudePath, 'auth', 'status'] : ['auth', 'status'],
      { cwd, env, timeout: CLI_PROBE_TIMEOUT_MS },
    );
    return stdout;
  } catch (err) {
    const failed = err as CliExecError & { code?: unknown };
    if (failed.code !== 1) {
      reportFindings('auth-status', exitCodeDrift(err), claudeVersionFor());
      return null;
    }
    return failed.stdout ?? '';
  }
}
