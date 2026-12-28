import type { FixPage } from './fixPages';

/**
 * Machine-readable error category on a failed IpcResponse, so the renderer can
 * branch on the kind of failure instead of pattern-matching the message string.
 * - `VALIDATION`: arguments failed the handler's zod schema (a renderer bug).
 * - `NOT_FOUND`: the referenced entity (task, file, branch, commit…) is missing.
 * - `UNSUPPORTED_CLI`: the Claude Code CLI is missing or older than the floor
 *   Dash requires (`MIN_CLAUDE_VERSION`); the renderer shows the upgrade panel
 *   instead of falling back to a shell.
 * - `UNTRUSTED_WORKSPACE`: Claude Code refused to start a background session
 *   because its workspace trust prompt was never accepted for the folder; the
 *   pane shows that prompt (`pty:trustWorkspace`) and starts again.
 * - `UNTRUSTED_ADD_DIR`: the same, for a folder the task adds (`--add-dir`);
 *   `data.folder` names it. The pane offers the same prompt, in that folder.
 * - `CONFLICT`: a conditional write found the row changed (or gone) since the
 *   version it named; `data` holds the current row, if any.
 * - `UNAUTHORIZED`: the project's connection has no token that works (Azure
 *   DevOps answered 401/403 to its PAT, or Dash can't decrypt the saved one);
 *   the renderer offers to reconnect.
 * - `GH_SIGNED_OUT`: a GitHub read failed and the GitHub CLI has no login;
 *   the renderer offers `gh auth login`.
 * - `GH_MISSING`: the same, with the GitHub CLI not on Dash's PATH; the
 *   renderer offers to install it.
 * - `AZ_SIGNED_OUT`: an Azure DevOps project with no PAT saved, whose Azure
 *   CLI has no login (or one Azure DevOps refuses); the renderer offers
 *   `az login`, or a token instead.
 * - `AZ_MISSING`: the same, with the Azure CLI not on Dash's PATH; the
 *   renderer offers to install it, or a token instead.
 * - `BUSY`: another process holds what the request needs (a git command
 *   holding the repository's index); trying again later may work.
 * - `ENV_UNREADABLE`: a task's session won't start on env values Dash can't
 *   decrypt (another build's or machine's keychain); the message names them,
 *   and the person enters them again in Task settings.
 * - `REMOTE`: git couldn't use a remote (a refused sign-in or access, a
 *   missing repository or commit, a rejected push, the network); the message
 *   says which and what to do, and `link` may name Dash's page for the fix.
 * - `PROMPT_OPEN`: a session asks something, so a message can't be sent to it.
 * - `STALE`: what a session was answered on is no longer what it asks.
 * - `NOT_TAKEN`: a session didn't take what was typed into it; nothing was sent.
 * - `UNKNOWN`: any other caught error (the default).
 */
export const IPC_ERROR_CODES = [
  'VALIDATION',
  'NOT_FOUND',
  'UNSUPPORTED_CLI',
  'UNTRUSTED_WORKSPACE',
  'UNTRUSTED_ADD_DIR',
  /** The caller cancelled the request (`lsp:cancel`). */
  'CANCELLED',
  /** What the request needs isn't there: the document's language server (not installed or
   *  failed), or an app to open a file with. */
  'UNAVAILABLE',
  /** A file read was given a directory. */
  'IS_DIRECTORY',
  'CONFLICT',
  'UNAUTHORIZED',
  'GH_SIGNED_OUT',
  'GH_MISSING',
  'AZ_SIGNED_OUT',
  'AZ_MISSING',
  'BUSY',
  'ENV_UNREADABLE',
  'REMOTE',
  /** A newer request of the same kind replaced it before it answered (a search typed on). */
  'SUPERSEDED',
  'PROMPT_OPEN',
  'STALE',
  'NOT_TAKEN',
  'UNKNOWN',
] as const;
export type IpcErrorCode = (typeof IPC_ERROR_CODES)[number];

/** A handler's answer when it succeeded; with no `T`, `{ success: true }`. */
export type IpcOk<T> = [T] extends [void]
  ? { success: true; data?: undefined }
  : { success: true; data: T };

interface IpcFailureOf<C extends IpcErrorCode> {
  success: false;
  error: string;
  code: C;
  /** Dash's page for the fix (one of `FIX_PAGES`): never a URL a server or
   *  git wrote, which stays plain text in `error`. */
  link?: FixPage;
}

/** A handler's answer when it failed: always coded; `D` is what a channel's
 *  coded failure carries (the current row on `CONFLICT`). */
export type IpcFailure<C extends IpcErrorCode = IpcErrorCode, D = never> = [D] extends [never]
  ? IpcFailureOf<C>
  : IpcFailureOf<C> & { data: D };

/**
 * What every invoke channel answers. `Coded` names the channel's failures
 * that carry data; every other code answers a plain `IpcFailure`.
 */
export type IpcResponse<T = void, Coded extends IpcFailure = never> =
  | IpcOk<T>
  | IpcFailure<Exclude<IpcErrorCode, Coded['code']>>
  | Coded;
