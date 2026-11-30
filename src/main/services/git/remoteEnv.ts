import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/** The git commands that may talk to a remote. */
const REMOTE_VERBS = new Set(['fetch', 'pull', 'push', 'clone', 'ls-remote']);

/**
 * The environment for a git run that talks to a remote: no prompt, so a
 * missing credential fails at once instead of hanging on a terminal no one
 * sees. `GIT_TERMINAL_PROMPT=0` stops only git's own prompt (a credential
 * helper still answers); `BatchMode=yes` stops ssh's (a key from the agent or
 * a file without a passphrase still signs in). The option goes after the ssh
 * command already set (`GIT_SSH_COMMAND`, else `core.sshCommand`, which the
 * env var would otherwise replace), and ssh keeps the first value of an
 * option, so one the person set wins. A `GIT_SSH` program alone is left be:
 * there is no command line to add to.
 */
export async function remoteEnv(cwd?: string): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  if (env.GIT_SSH && !env.GIT_SSH_COMMAND) return env;
  const ssh =
    env.GIT_SSH_COMMAND ||
    (await execFileAsync('git', ['config', '--get', 'core.sshCommand'], {
      cwd,
      timeout: 5_000,
    }).then(
      ({ stdout }) => stdout.trim(),
      () => '',
    )) ||
    'ssh';
  return { ...env, GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes` };
}

/** `remoteEnv` for a git run whose verb (`args[0]`) may reach a remote; undefined (inherit) otherwise. */
export const envForGit = (
  cwd: string | undefined,
  args: readonly string[],
): Promise<NodeJS.ProcessEnv | undefined> =>
  REMOTE_VERBS.has(args[0] ?? '') && !args.includes('--get-url')
    ? remoteEnv(cwd)
    : Promise.resolve(undefined);
