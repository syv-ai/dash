import { z } from 'zod';
import type { AccountSignIn } from '@shared/accounts';
import { parseClaudeVersion } from './claudeVersions';
import {
  SUPERVISOR_STATES,
  SUPERVISOR_STATUSES,
  isDispatchFailure,
  parseDispatchOutput,
  parseUntrustedAddDir,
  parseUntrustedRoot,
} from './supervisorOutput';
import { checkShape } from './check';
import { driftValue, type DriftFinding } from './types';

/**
 * Claude Code's command-line output Dash reads: `claude agents --json` and
 * `claude auth status` (documented script interfaces: strict, new fields
 * report), `claude --version`, `claude --bg`'s dispatch line, and exit codes.
 */

const opt = <T extends z.ZodType>(t: T) => t.optional();

/** One `claude agents --json --all` row, as 2.1.332 prints it (live listing, 44 rows). */
export const agentsRowSchema = z.strictObject({
  id: opt(z.string()),
  sessionId: opt(z.string()),
  name: opt(z.string()),
  cwd: z.string(),
  kind: z.enum(['background', 'interactive']),
  startedAt: z.number(),
  state: opt(z.enum(SUPERVISOR_STATES)),
  // Present only on a row with a live process (2.1.332).
  status: opt(z.enum(SUPERVISOR_STATUSES)),
  waitingFor: opt(z.string()),
  pid: opt(z.number()),
  detail: opt(z.string()),
});

/** Drift in a whole listing: rows are checked alike, so paths read `[].field`. */
export function checkAgentsJson(stdout: string): DriftFinding[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return [{ kind: 'unparseable-output', path: 'stdout' }];
  }
  return checkShape(z.array(agentsRowSchema), raw);
}

/**
 * `claude --bg`'s output should be one Dash knows the words for: the
 * `backgrounded · <id>` line, or a refusal it acts on: couldn't start, the
 * workspace isn't trusted, or an `--add-dir` folder isn't ("Added folder not
 * trusted: <path>. Leave out its --add-dir …", 2.1.332, live). Anything else
 * is drift: Dash shows the CLI's words as they are.
 */
export function checkDispatchOutput(output: string): DriftFinding[] {
  const known =
    parseDispatchOutput(output) !== null ||
    isDispatchFailure(output) ||
    parseUntrustedRoot(output) !== null ||
    parseUntrustedAddDir(output) !== null;
  return known ? [] : [{ kind: 'unparseable-output', path: 'stdout' }];
}

/** How a session signs in, as `claude auth status` names it (code.claude.com/docs/en/cli-reference). */
export const AUTH_METHODS = [
  'none',
  'claude.ai',
  'oauth_token',
  'api_key',
  'api_key_helper',
  'third_party',
] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

/**
 * `claude auth status`'s JSON, which it prints with exit 0 when signed in and
 * 1 when not. The first four fields are documented; the rest were seen live
 * (2.1.353) and are not, so each is optional and loose.
 */
export const authStatusSchema = z.strictObject({
  loggedIn: z.boolean(),
  authMethod: z.enum(AUTH_METHODS),
  loginExpiresAt: z.string().nullable(),
  configDirectory: z.string(),
  // Seen live, undocumented.
  apiProvider: opt(z.string()),
  apiKeySource: opt(z.string()),
  subscriptionType: opt(z.string()),
  planTier: opt(z.string()),
  storedClaudeAiLogin: opt(z.boolean()),
  analyticsDisabled: opt(z.boolean()),
  projectsDirectory: opt(z.string()),
  consoleProfileSignInOffered: opt(z.boolean()),
  consoleProfileSignInFirst: opt(z.boolean()),
  // The account's identity: `readSignIn` alone reads the email, and nothing keeps any of it.
  email: opt(z.string()),
  orgId: opt(z.string()),
  orgName: opt(z.string()),
  storedLoginOrganizationUuid: opt(z.string()),
});

function parseAuthStatus(stdout: string): { raw: unknown; findings: DriftFinding[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return { raw: null, findings: [{ kind: 'unparseable-output', path: 'stdout' }] };
  }
  return { raw, findings: checkShape(authStatusSchema, raw) };
}

/**
 * The sign-in method in `claude auth status`'s output (null when it names
 * none Dash knows), and the output's drift. Nothing else leaves: the output
 * names the account (email, organisation).
 */
export function readAuthStatus(stdout: string): {
  authMethod: AuthMethod | null;
  findings: DriftFinding[];
} {
  const { raw, findings } = parseAuthStatus(stdout);
  const method = (raw as { authMethod?: unknown } | null)?.authMethod;
  return { authMethod: AUTH_METHODS.find((m) => m === method) ?? null, findings };
}

/**
 * Whether that output says someone is signed in, and as whom, for Settings
 * alone to show; `signIn` is null when it says neither.
 */
export function readSignIn(stdout: string): {
  signIn: AccountSignIn | null;
  findings: DriftFinding[];
} {
  const { raw, findings } = parseAuthStatus(stdout);
  const { loggedIn, email } = (raw ?? {}) as { loggedIn?: unknown; email?: unknown };
  if (typeof loggedIn !== 'boolean') return { signIn: null, findings };
  const known = loggedIn && typeof email === 'string' && email;
  return { signIn: { signedIn: loggedIn, email: known || null }, findings };
}

/** `claude --version` should start with `M.m.p`. */
export function checkVersionOutput(stdout: string): DriftFinding[] {
  return parseClaudeVersion(stdout.trim()) ? [] : [{ kind: 'unparseable-output', path: 'stdout' }];
}

/**
 * A CLI call that exited non-zero where Dash expected success, as a finding;
 * none for a failure that isn't an exit status (a timeout, a missing binary).
 */
export function exitCodeDrift(err: unknown): DriftFinding[] {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'number') return [];
  const value = driftValue(code);
  return [{ kind: 'unexpected-exit-code', path: 'exit', ...(value ? { value } : {}) }];
}
