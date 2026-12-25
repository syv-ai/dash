import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';

/**
 * Turn a failed Azure DevOps request into a message the user can act on.
 *
 * ADO's failure modes don't map one-to-one onto statuses: a bad PAT usually comes
 * back as 401, but some endpoints answer 203 with the HTML sign-in page, and an
 * anonymous request is redirected to that page (which fetch follows to a 200). A
 * 404 carries an empty body, so the raw `ADO API 404:` said nothing about which
 * part of the config was wrong.
 */
export interface AdoFailure {
  status?: number;
  body?: string;
  contentType?: string | null;
  /** Set when fetch itself threw (network down, DNS, timeout). */
  error?: unknown;
}

interface AdoFailureContext {
  organizationUrl: string;
  project: string;
  /** What signed the request: the saved PAT, or the Azure CLI's login. */
  auth: 'pat' | 'az';
  /** The PAT or token, scrubbed from anything echoed back from the response body. */
  secret?: string;
}

const WHERE = 'Update it in Project Settings → Azure DevOps.';
const AZ_FIX =
  "Sign in with az login (for the organization's tenant), or use a personal access token in Project Settings → Azure DevOps.";

/** The Azure CLI has no login Dash can take a token from. `AZ_SIGNED_OUT`
 *  over IPC, so the renderer can offer `az login`; also what Azure DevOps
 *  refusing the CLI's token reads as (another tenant's or account's login). */
export class AzSignedOutError extends IpcError {
  constructor(message = "The Azure CLI isn't signed in (az login)") {
    super(message, 'AZ_SIGNED_OUT');
    this.name = 'AzSignedOutError';
  }
}

/** The Azure CLI isn't on Dash's PATH. `AZ_MISSING` over IPC, so the renderer can offer to install it. */
export class AzCliMissingError extends IpcError {
  constructor() {
    super("The Azure CLI (az) isn't installed", 'AZ_MISSING');
    this.name = 'AzCliMissingError';
  }
}

/** Whether Azure DevOps refused the PAT: 401 or 403, or its sign-in page (a
 *  203, or HTML where JSON was asked for), which is how some endpoints answer
 *  a bad token. Takes a failed answer or an `AdoRequestError`, which carry both. */
export function isAdoAuthRefusal(failure: {
  status?: number;
  contentType?: string | null;
}): boolean {
  const status = failure.status ?? 0;
  return (
    status === 401 ||
    status === 403 ||
    status === 203 ||
    /text\/html/i.test(failure.contentType ?? '')
  );
}

export function describeAdoFailure(failure: AdoFailure, ctx: AdoFailureContext): string {
  if (failure.error !== undefined) {
    if (failure.error instanceof Error && failure.error.name === 'AbortError') {
      return "Azure DevOps didn't respond in time. Try again in a moment.";
    }
    return "Couldn't reach Azure DevOps. Check your network connection and the organization URL.";
  }

  const status = failure.status ?? 0;

  // A 403 is the token's scope; the other refusals, the token itself.
  if (ctx.auth === 'az' && isAdoAuthRefusal(failure)) {
    return status === 403
      ? `Your Azure CLI login doesn't have access to this. ${AZ_FIX}`
      : `Azure DevOps refused your Azure CLI login: it may be for another tenant or account. ${AZ_FIX}`;
  }
  if (isAdoAuthRefusal(failure) && status !== 403) {
    return `Azure DevOps rejected the Personal Access Token: it may be expired, revoked or mistyped. ${WHERE}`;
  }
  if (status === 403) {
    return `The Personal Access Token doesn't have access to this. It needs the Work Items (Read & write) scope. ${WHERE}`;
  }
  if (status === 404) {
    return `Azure DevOps couldn't find project "${ctx.project}" in ${ctx.organizationUrl}. Check the organization URL and project name in Project Settings → Azure DevOps, and that ${ctx.auth === 'az' ? 'your login' : 'the token'} can see this project.`;
  }

  const detail = scrub(bodyMessage(failure.body ?? ''), ctx.secret);
  return `Azure DevOps request failed (HTTP ${status})${detail ? `: ${detail}` : '.'}`;
}

/** The first line of what an error's body says, which is where Azure DevOps puts the reason; ''
 *  for a page of HTML or JSON without a message. */
function bodyMessage(body: string): string {
  if (/^\s*</.test(body)) return '';
  let said = body;
  try {
    const { message } = (JSON.parse(body) ?? {}) as { message?: unknown };
    said = typeof message === 'string' ? message : '';
  } catch (err) {
    // Not JSON: its text is the message.
    caught('adoErrors.body', err);
  }
  return said
    .trim()
    .split(/[\r\n]/, 1)[0]!
    .trimEnd()
    .slice(0, 200);
}

function scrub(text: string, secret?: string): string {
  return secret ? text.split(secret).join('***') : text;
}
