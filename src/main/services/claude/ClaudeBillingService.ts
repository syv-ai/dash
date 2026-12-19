import { createHash } from 'crypto';
import type { ClaudeBilling } from '@shared/claudeBilling';
import { exitCodeDrift, readAuthStatus, type AuthMethod } from '@main/claudeContract/cliSchemas';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { broadcast } from '@main/utils/broadcast';
import { execCli, type CliExecError } from '@main/utils/cliExec';
import { claudeBilling } from './claudeBilling';
import { findClaudePath } from './claudeCli';
import { CLI_PROBE_TIMEOUT_MS } from './cliDetection';

/** What a read found: the sign-in method (null when none Dash knows), or nothing when it couldn't run. */
type AuthRead = { authMethod: AuthMethod | null } | null;

/**
 * `claude auth status` in `cwd` under `env`, as the task's session would sign
 * in: the folder's settings can name an `apiKeyHelper`, and the env an API key,
 * a gateway token or a cloud provider. Exit 1 is "not signed in", with the
 * same JSON. Never throws.
 */
async function readAuthMethod(cwd: string, env: Record<string, string>): Promise<AuthRead> {
  const claudePath = await findClaudePath();
  if (!claudePath) return null;
  const isWin = process.platform === 'win32';
  let stdout: string;
  try {
    ({ stdout } = await execCli(
      isWin ? 'cmd.exe' : claudePath,
      isWin ? ['/c', claudePath, 'auth', 'status'] : ['auth', 'status'],
      { cwd, env, timeout: CLI_PROBE_TIMEOUT_MS },
    ));
  } catch (err) {
    const failed = err as CliExecError & { code?: unknown };
    if (failed.code !== 1) {
      reportFindings('auth-status', exitCodeDrift(err), claudeVersionFor());
      return null;
    }
    stdout = failed.stdout ?? '';
  }
  const { authMethod, findings } = readAuthStatus(stdout);
  reportFindings('auth-status', findings, claudeVersionFor());
  return { authMethod };
}

/** One read's inputs, hashed: the env holds secrets, which are compared, never kept. */
function inputsKey(cwd: string, env: Record<string, string>): string {
  const entries = Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256')
    .update(JSON.stringify([cwd, entries]))
    .digest('hex');
}

/**
 * How each task's session is billed (`claude:billing`), read from its sign-in
 * as its session starts. A task whose read failed, or that has none yet, has
 * no entry: the header then names no billing rather than guess.
 */
class ClaudeBillingServiceImpl {
  private billing = new Map<string, ClaudeBilling>();
  /** Per task, the inputs of its last read, settled or in flight. */
  private readFor = new Map<string, string>();

  /**
   * Read the task's billing in the background, unless it was read for this
   * folder and env already: the sign-in is the person's, and a read is a
   * Claude Code start.
   */
  refresh(taskId: string, cwd: string, env: Record<string, string>): void {
    const key = inputsKey(cwd, env);
    if (this.readFor.get(taskId) === key) return;
    this.readFor.set(taskId, key);
    void readAuthMethod(cwd, env).then((read) => {
      // A newer read, or the task's session gone, speaks for it now.
      if (this.readFor.get(taskId) !== key) return;
      // A read that couldn't run is tried again at the next start.
      if (!read) this.readFor.delete(taskId);
      this.set(taskId, read && claudeBilling(read.authMethod, env));
    });
  }

  /** Forget the task's billing, as its session is gone. */
  forget(taskId: string): void {
    this.readFor.delete(taskId);
    this.set(taskId, null);
  }

  getAll(): Record<string, ClaudeBilling> {
    return Object.fromEntries(this.billing);
  }

  private set(taskId: string, billing: ClaudeBilling | null): void {
    if ((this.billing.get(taskId) ?? null) === billing) return;
    if (billing) this.billing.set(taskId, billing);
    else this.billing.delete(taskId);
    broadcast('claude:billing', this.getAll());
  }
}

export const claudeBillingService = new ClaudeBillingServiceImpl();
