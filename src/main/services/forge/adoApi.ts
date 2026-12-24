import { trimEnd } from '@shared/trimChars';
import type { AzureDevOpsWorkItem, AzureDevOpsWorkItemRef } from '@shared/ado';
import { ADO_CLOSED_STATES, ISSUE_LIST_LIMIT } from '@shared/issues';
import type { PrCheck } from '@shared/pr';
import { IpcError } from '@main/utils/errors';
import { normalizeAdoProject } from '@shared/urls';
import {
  AzCliMissingError,
  AzSignedOutError,
  describeAdoFailure,
  isAdoAuthRefusal,
} from './adoErrors';
import { azToken, forgetAzAnswer, forgetAzAnswers } from './azCli';
import { forgetMissingTenants, orgTenant } from './adoTenant';
import { adoTextAsMarkdown } from './htmlToMarkdown';
import { adoChecks } from './prRelevance';

const TIMEOUT_MS = 15_000;
export const API_VERSION = '7.1';

/** How Dash signs its requests to Azure DevOps: the PAT the person saved for
 *  the project, or a token from the Azure CLI's login, asked per request. */
export type AdoAuth = { kind: 'pat'; pat: string } | { kind: 'az' };

/** An Azure DevOps project and how to sign requests to it. Main's own: no
 *  secret in it goes to the renderer. */
export interface AdoAccess {
  organizationUrl: string;
  project: string;
  auth: AdoAuth;
}

/** A failed Azure DevOps call, with the HTTP status and content type when
 *  there was a response (see `isAdoAuthRefusal`), and what signed it. */
export class AdoRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly contentType?: string | null,
    readonly auth: AdoAuth['kind'] = 'pat',
  ) {
    super(message);
    this.name = 'AdoRequestError';
  }
}

/** The `Authorization` header for `access`, the secret in it, and (az) the
 *  tenant it is for. The Azure CLI's token is for the organization's tenant
 *  (`orgTenant`), so whichever tenant az defaults to doesn't matter; without
 *  one, it throws why. Azure DevOps out of reach throws as a request that
 *  couldn't reach it does, with az never asked: offline is no missing login. */
async function authorization(
  access: AdoAccess,
  context: Parameters<typeof describeAdoFailure>[1],
): Promise<{ header: string; secret: string; tenant?: string | null }> {
  if (access.auth.kind === 'pat') {
    const { pat } = access.auth;
    return { header: 'Basic ' + Buffer.from(':' + pat).toString('base64'), secret: pat };
  }
  let tenant: string | null;
  try {
    tenant = await orgTenant(access.organizationUrl);
  } catch (error) {
    throw new AdoRequestError(describeAdoFailure({ error }, context), undefined, null, 'az');
  }
  const answer = await azToken(tenant);
  if (answer.status === 'signed-in') {
    return { header: `Bearer ${answer.token}`, secret: answer.token, tenant };
  }
  if (answer.status === 'signed-out') throw new AzSignedOutError();
  if (answer.status === 'missing') throw new AzCliMissingError();
  throw new AdoRequestError(
    "The Azure CLI didn't give Dash a token for Azure DevOps.",
    undefined,
    null,
    'az',
  );
}

/** The project name URL-encoded as a path segment: a space left raw makes a 404
 *  the pickers show as "No results found". Normalized first, so a config saved
 *  encoded (`AI%20og%20DT`) isn't encoded twice. */
export function adoProjectSegment(config: Pick<AdoAccess, 'project'>): string {
  return encodeURIComponent(normalizeAdoProject(config.project));
}

export interface AdoRequestOptions {
  method?: string;
  body?: unknown;
  contentType?: string;
  apiVersion?: string;
  /** `text`: ask for and answer the body as plain text (a build log), not JSON. */
  responseType?: 'json' | 'text';
}

/**
 * One Azure DevOps REST call. A plain function (no `this`), so it can be passed
 * around as an injectable default. Bad auth answers 401 rather than a sign-in
 * page (`X-TFS-FedAuthRedirect: Suppress`); failures throw AdoRequestError.
 */
export async function adoRequest(
  config: AdoAccess,
  path: string,
  options?: AdoRequestOptions,
): Promise<unknown> {
  const baseUrl = trimEnd(config.organizationUrl, '/');
  const separator = path.includes('?') ? '&' : '?';
  const url = `${baseUrl}/${path}${separator}api-version=${options?.apiVersion ?? API_VERSION}`;

  const auth = config.auth.kind;
  const where = { organizationUrl: baseUrl, project: normalizeAdoProject(config.project), auth };
  const { header, secret, tenant } = await authorization(config, where);
  const context = { ...where, secret };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: options?.method ?? 'GET',
        headers: {
          Authorization: header,
          'Content-Type': options?.contentType ?? 'application/json',
          'X-TFS-FedAuthRedirect': 'Suppress',
          ...(options?.responseType === 'text' ? { Accept: 'text/plain' } : {}),
        },
        body: options?.body ? JSON.stringify(options.body) : undefined,
        // The credential goes to this host only: a redirect fails the request.
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error) {
      throw new AdoRequestError(describeAdoFailure({ error }, context), undefined, null, auth);
    }

    // 203 and HTML answers are ADO's sign-in page, not data; resp.ok alone lets them through.
    const contentType = resp.headers.get('content-type');
    if (!resp.ok || resp.status === 203 || /text\/html/i.test(contentType ?? '')) {
      const body = await resp.text().catch(() => '');
      // A refused token (not a 403: that is the login's access) is asked of az
      // again next time, so a new `az login` counts without Check again.
      if (
        tenant !== undefined &&
        resp.status !== 403 &&
        isAdoAuthRefusal({ status: resp.status, contentType })
      ) {
        forgetAzAnswer(tenant);
      }
      throw new AdoRequestError(
        describeAdoFailure({ status: resp.status, body, contentType }, context),
        resp.status,
        contentType,
        auth,
      );
    }

    // A write like DELETE …/likes answers 204 with no body. The timeout
    // still runs while the body streams, so a slow body fails as fetch does.
    let text: string;
    try {
      text = await resp.text();
    } catch (error) {
      throw new AdoRequestError(describeAdoFailure({ error }, context), undefined, null, auth);
    }
    if (options?.responseType === 'text') return text;
    return text ? (JSON.parse(text) as unknown) : null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Whether Dash has a credential to send for `access`: its PAT, or a token
 *  the Azure CLI gives for the organization's tenant. Says nothing of
 *  whether Azure DevOps will take it. */
export async function hasAdoCredential(access: AdoAccess): Promise<boolean> {
  if (access.auth.kind === 'pat') return true;
  return (await azToken(await orgTenant(access.organizationUrl))).status === 'signed-in';
}

/** The tenant the Azure CLI signs in to for `access`'s organization, or null when it names none. */
export function getAdoTenant(access: Pick<AdoAccess, 'organizationUrl'>): Promise<string | null> {
  return orgTenant(access.organizationUrl);
}

/** Forget what the Azure CLI and the tenant lookups answered: the person
 *  says they signed in, or installed az. */
export function forgetAdoCliAnswers(): void {
  forgetAzAnswers();
  forgetMissingTenants();
}

/** The id of the identity the credential belongs to (what a reviewer vote is cast as). */
export async function getMyAdoId(config: AdoAccess): Promise<string> {
  // connectionData only answers on the preview version; plain 7.1 is a 400.
  const data = (await adoRequest(config, '_apis/connectionData', {
    apiVersion: '7.1-preview',
  })) as { authenticatedUser?: { id?: unknown } };
  const id = data.authenticatedUser?.id;
  if (typeof id !== 'string' || !id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) {
    throw new AdoRequestError('Azure DevOps did not say who the token belongs to', 401);
  }
  return id;
}

/** Resolves when the config works; rejects with a message saying what to fix. */
export async function testAdoConnection(config: AdoAccess): Promise<void> {
  await adoRequest(config, `${adoProjectSegment(config)}/_apis/wit/queries`, { method: 'GET' });
}

export async function searchAdoWorkItems(
  config: AdoAccess,
  query: string,
): Promise<AzureDevOpsWorkItem[]> {
  const ids = await searchAdoWorkItemIds(config, query, {
    newestBy: 'System.ChangedDate',
    top: ISSUE_LIST_LIMIT,
  });
  return ids.length === 0 ? [] : listedWorkItems(config, ids);
}

/** Work item types and the states that end an item of any of them. */
export interface EndedStates {
  types: readonly string[];
  states: readonly string[];
}

/** The order a query's work items come in, the newest first by `newestBy`, and how many at most. */
interface WorkItemOrder {
  newestBy: 'System.ChangedDate' | 'System.CreatedDate';
  top: number;
}

/** The ids of the project's work items matching `query`, or for an empty one
 *  of the open ones (`openCondition`). */
export async function searchAdoWorkItemIds(
  config: AdoAccess,
  query: string,
  { ended = [], ...order }: WorkItemOrder & { ended?: readonly EndedStates[] },
): Promise<number[]> {
  const trimmed = query.trim();

  // A number (or "#123") is almost always a work-item id, which title CONTAINS
  // won't match: try the id first, then the title search. Ids are the
  // organization's, so the id query keeps to the project too.
  const idMatch = trimmed.match(/^#?(\d+)$/);
  if (idMatch) {
    const ids = await projectWorkItemIds(
      config,
      `[System.Id] = ${parseInt(idMatch[1]!, 10)}`,
      order,
    );
    if (ids.length > 0) return ids;
  }

  return projectWorkItemIds(
    config,
    trimmed ? `[System.Title] CONTAINS ${wiqlString(trimmed)}` : openCondition(ended),
    order,
  );
}

/** The longest an open listing's condition gets: Azure DevOps refuses a query
 *  over 32K characters, the rest of ours included. */
const MAX_CONDITION_CHARS = 30_000;

/**
 * The WIQL for a work item still open: in no state that ends an item of its
 * own type (`ended`), as another type can still work in a state of that name.
 * `ADO_CLOSED_STATES` end the items of a type `ended` doesn't name, and all
 * of them where naming every type makes the query too long.
 */
function openCondition(ended: readonly EndedStates[]): string {
  const inList = (names: readonly string[]) => `(${names.map(wiqlString).join(', ')})`;
  const byName = `[System.State] NOT IN ${inList(ADO_CLOSED_STATES)}`;
  if (ended.length === 0) return byName;
  const named = ended.flatMap(({ types }) => types);
  const condition = [
    ...ended.map(
      ({ types, states }) =>
        `([System.WorkItemType] NOT IN ${inList(types)} OR [System.State] NOT IN ${inList(states)})`,
    ),
    `([System.WorkItemType] IN ${inList(named)} OR ${byName})`,
  ].join(' AND ');
  return condition.length <= MAX_CONDITION_CHARS ? condition : byName;
}

/** The ids of the project's work items `where` holds. `@project` is the route's project, named or by GUID; without it
 *  WIQL searches every project in the organization. */
async function projectWorkItemIds(
  config: AdoAccess,
  where: string,
  { newestBy, top }: WorkItemOrder,
): Promise<number[]> {
  const wiql = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${where} ORDER BY [${newestBy}] DESC`;
  const result = (await adoRequest(
    config,
    `${adoProjectSegment(config)}/_apis/wit/wiql?$top=${top}`,
    { method: 'POST', body: { query: wiql } },
  )) as { workItems?: { id: number }[] };
  return result.workItems?.map((w) => w.id) ?? [];
}

const PROJECT_GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `text` as a WIQL string literal, which escapes a quote by doubling it. */
function wiqlString(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

/**
 * Work item `id` with its parents and its text in Markdown: the one read
 * that converts a work item's text, an item at a time, as the HTML converter
 * is too slow to run over every row of a listing.
 */
export async function getAdoWorkItem(config: AdoAccess, id: number): Promise<AzureDevOpsWorkItem> {
  const raw = await readAdoWorkItem(config, id);
  const item: AzureDevOpsWorkItem = { ...listedWorkItem(raw, config), ...workItemText(raw) };
  await resolveParents(config, [raw], [item]);
  return item;
}

/** Work items `ids` as Azure DevOps answers them, with every field and their relations. */
export async function readAdoWorkItems(config: AdoAccess, ids: number[]): Promise<RawWorkItem[]> {
  // Azure DevOps takes no `fields` beside `$expand`: the relations come with every field.
  const result = (await adoRequest(
    config,
    `${adoProjectSegment(config)}/_apis/wit/workitems?ids=${ids.join(',')}&$expand=relations`,
  )) as { value: RawWorkItem[] };
  return result.value;
}

/** Work item `id` of the project as Azure DevOps answers it, or `NOT_FOUND`. */
export async function readAdoWorkItem(config: AdoAccess, id: number): Promise<RawWorkItem> {
  const [raw] = await readAdoWorkItems(config, [id]).catch((err: unknown) => {
    // Its answer for an id it has no item for.
    if (err instanceof AdoRequestError && err.status === 404) {
      throw new IpcError(`Work item ${id} not found`, 'NOT_FOUND');
    }
    throw err;
  });
  // An id is the organization's, whatever project the route names: one of
  // another project's items is no more this project's than a missing one.
  // Azure DevOps gives the item's project by name, so a connection that names
  // its project by GUID has nothing to compare and takes what the route answers.
  const named = normalizeAdoProject(config.project);
  const project = raw?.fields['System.TeamProject'];
  const elsewhere =
    !PROJECT_GUID.test(named) &&
    (typeof project !== 'string' || project.toLowerCase() !== named.toLowerCase());
  if (!raw || elsewhere) {
    throw new IpcError(`Work item ${id} not found`, 'NOT_FOUND');
  }
  return raw;
}

/** A work item's text fields in Markdown, those with none left undefined. */
export function workItemText(raw: RawWorkItem): Pick<AzureDevOpsWorkItem, AdoTextField> {
  const formats = raw.multilineFieldsFormat ?? {};
  const text = (field: AdoTextField) =>
    adoTextAsMarkdown(
      raw.fields[TEXT_FIELDS[field]] as string | undefined,
      isMarkdown(formats[TEXT_FIELDS[field]]),
    ) || undefined;
  return {
    description: text('description'),
    acceptanceCriteria: text('acceptanceCriteria'),
    reproSteps: text('reproSteps'),
  };
}

/** Policy evaluations are a preview API that an organization or a token's scope can refuse
 *  for good (a 403, or a 404 without the API): a refusal of that one resource, while the PR's
 *  statuses read, is no evaluations rather than a failed read. An HTML answer is the sign-in
 *  page, a refused token. */
function evaluationsRefused(err: unknown): boolean {
  return (
    err instanceof AdoRequestError &&
    (err.status === 403 || err.status === 404) &&
    !/text\/html/i.test(err.contentType ?? '')
  );
}

/** The credential refused, which the person can fix, unlike an outage. */
const credentialRefused = (err: unknown): boolean =>
  err instanceof AzSignedOutError || (err instanceof AdoRequestError && isAdoAuthRefusal(err));

/** A PR's checks as far as they could be read. `incomplete` when a part of them (its
 *  policy evaluations or its statuses) couldn't be, so a check there may be missing;
 *  `reason` is why, a refused credential first, as that is what the person can fix.
 *  Evaluations refused for good (`evaluationsRefused`) are none, not a gap. */
export type AdoChecksRead =
  | { checks: PrCheck[]; incomplete: false }
  | { checks: PrCheck[]; incomplete: true; reason: unknown };

/** A PR's checks (see adoChecks) from its policy evaluations (with the project id)
 *  and statuses, as far as each reads. */
export async function getAdoPullRequestChecks(
  config: AdoAccess,
  repositoryName: string,
  prId: number,
  projectId: string | undefined,
): Promise<AdoChecksRead> {
  const [evaluations, statuses] = await Promise.allSettled([
    projectId
      ? adoRequest(
          config,
          `${adoProjectSegment(config)}/_apis/policy/evaluations?artifactId=${encodeURIComponent(
            `vstfs:///CodeReview/CodeReviewId/${projectId}/${prId}`,
          )}`,
          // Policy evaluations exist only as a preview API.
          { apiVersion: `${API_VERSION}-preview.1` },
        )
      : Promise.resolve(null),
    adoRequest(
      config,
      `${adoProjectSegment(config)}/_apis/git/repositories/${encodeURIComponent(repositoryName)}/pullRequests/${prId}/statuses`,
    ),
  ]);
  const failures: unknown[] = [];
  if (statuses.status === 'rejected') failures.push(statuses.reason);
  if (evaluations.status === 'rejected' && !evaluationsRefused(evaluations.reason)) {
    failures.push(evaluations.reason);
  }
  // Without the project id the evaluations can't be asked for: a part not read.
  if (!projectId)
    failures.push(new Error("The PR's project is unknown: its policy evaluations can't be read"));
  const values = (r: PromiseSettledResult<unknown>): unknown =>
    r.status === 'fulfilled' ? (r.value as { value?: unknown } | null)?.value : null;
  const projectUrl = `${trimEnd(config.organizationUrl, '/')}/${adoProjectSegment(config)}`;
  const checks = adoChecks(
    values(evaluations),
    values(statuses),
    (buildId) => `${projectUrl}/_build/results?buildId=${buildId}`,
  );
  if (failures.length === 0) return { checks, incomplete: false };
  return { checks, incomplete: true, reason: failures.find(credentialRefused) ?? failures[0] };
}

export async function postAdoBranchComment(
  config: AdoAccess,
  workItemId: number,
  branch: string,
  /** Dash made the branch for the task; false for an existing branch. */
  created = true,
): Promise<void> {
  const intro = created
    ? 'A task branch has been created for this work item:'
    : 'A task is working on this work item on an existing branch:';
  const comment = `${intro}\n\n<code>${branch}</code>`;

  await adoRequest(config, `${adoProjectSegment(config)}/_apis/wit/workitems/${workItemId}`, {
    method: 'PATCH',
    contentType: 'application/json-patch+json',
    body: [
      {
        op: 'add',
        path: '/fields/System.History',
        value: comment,
      },
    ],
  });
}

/** What a listing reads of each work item: what its rows show, none of its long text. */
const LISTED_FIELDS = [
  'System.Id',
  'System.Title',
  'System.State',
  'System.WorkItemType',
  'System.AssignedTo',
  'System.Tags',
].join(',');

/** Work items `ids` as a listing shows them. */
async function listedWorkItems(config: AdoAccess, ids: number[]): Promise<AzureDevOpsWorkItem[]> {
  const result = (await adoRequest(
    config,
    `${adoProjectSegment(config)}/_apis/wit/workitems?ids=${ids.join(',')}&fields=${LISTED_FIELDS}`,
  )) as { value: RawWorkItem[] };
  return result.value.map((raw) => listedWorkItem(raw, config));
}

/** Walk parent links up to 3 levels (e.g. Task → Story → Feature → Epic) */
async function resolveParents(
  config: AdoAccess,
  rawItems: RawWorkItem[],
  mapped: AzureDevOpsWorkItem[],
): Promise<void> {
  const PARENT_REL = 'System.LinkTypes.Hierarchy-Reverse';

  const parentIdMap = new Map<number, number[]>(); // itemId → chain of parent IDs
  for (const raw of rawItems) {
    const parentRel = raw.relations?.find((r) => r.rel === PARENT_REL);
    if (parentRel) {
      const parentId = extractIdFromUrl(parentRel.url);
      if (parentId) parentIdMap.set(raw.id, [parentId]);
    }
  }

  if (parentIdMap.size === 0) return;

  const allParentIds = new Set<number>();
  const fetched = new Map<number, AzureDevOpsWorkItemRef>();

  for (let level = 0; level < 3; level++) {
    const idsToFetch = new Set<number>();
    for (const chain of parentIdMap.values()) {
      const lastId = chain[chain.length - 1]!;
      if (!fetched.has(lastId)) idsToFetch.add(lastId);
    }
    for (const id of allParentIds) idsToFetch.delete(id);
    if (idsToFetch.size === 0) break;

    try {
      // Fetch with relations expanded (cannot combine $expand with fields)
      const result = (await adoRequest(
        config,
        `${adoProjectSegment(config)}/_apis/wit/workitems?ids=${[...idsToFetch].join(',')}&$expand=relations`,
      )) as { value: Array<RawWorkItem> };

      for (const raw of result.value) {
        fetched.set(raw.id, workItemRef(raw, config));
        allParentIds.add(raw.id);

        const nextParent = raw.relations?.find((r) => r.rel === PARENT_REL);
        if (nextParent) {
          const nextId = extractIdFromUrl(nextParent.url);
          if (nextId) {
            for (const chain of parentIdMap.values()) {
              if (chain[chain.length - 1] === raw.id) {
                chain.push(nextId);
              }
            }
          }
        }
      }
    } catch {
      break; // Best effort — stop if any level fails
    }
  }

  for (const item of mapped) {
    const chain = parentIdMap.get(item.id);
    if (chain) {
      item.parents = chain.map((id) => fetched.get(id)).filter(Boolean) as AzureDevOpsWorkItemRef[];
    }
  }
}

function extractIdFromUrl(url: string): number | null {
  const match = url.match(/\/workItems\/(\d+)$/i);
  return match ? parseInt(match[1]!, 10) : null;
}

/** A work item as its parents' chain names it. */
function workItemRef(raw: RawWorkItem, config: AdoAccess): AzureDevOpsWorkItemRef {
  const fields = raw.fields;
  const baseUrl = trimEnd(config.organizationUrl, '/');
  return {
    id: raw.id,
    title: (fields['System.Title'] as string) ?? '',
    state: (fields['System.State'] as string) ?? '',
    type: (fields['System.WorkItemType'] as string) ?? '',
    url:
      raw._links?.html?.href || `${baseUrl}/${adoProjectSegment(config)}/_workitems/edit/${raw.id}`,
  };
}

/** A work item as a listing shows it: no text, no parents. */
export function listedWorkItem(raw: RawWorkItem, config: AdoAccess): AzureDevOpsWorkItem {
  const fields = raw.fields;
  const tags = fields['System.Tags'] as string | undefined;
  return {
    ...workItemRef(raw, config),
    assignedTo: identityName(fields['System.AssignedTo']),
    tags: tags
      ? tags
          .split(';')
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined,
  };
}

/** The name of an identity field's person (who made it, who it is assigned to). */
export function identityName(field: unknown): string | undefined {
  const person = field as { displayName?: string; uniqueName?: string } | undefined;
  return person?.displayName ?? person?.uniqueName;
}

/** A work item's text fields that Azure DevOps keeps as HTML or Markdown. */
type AdoTextField = 'description' | 'acceptanceCriteria' | 'reproSteps';

/** Each text field Dash reads, by its reference name. */
const TEXT_FIELDS: Record<AdoTextField, string> = {
  description: 'System.Description',
  acceptanceCriteria: 'Microsoft.VSTS.Common.AcceptanceCriteria',
  reproSteps: 'Microsoft.VSTS.TCM.ReproSteps',
};

/** Whether Azure DevOps says a text is Markdown (`markdown`), not HTML (`html`, or nothing said). */
export function isMarkdown(format: string | undefined): boolean {
  return format?.toLowerCase() === 'markdown';
}

/** A work item as Azure DevOps answers it. */
export interface RawWorkItem {
  id: number;
  fields: Record<string, unknown>;
  /** Per text field, by reference name: `markdown` or `html`. */
  multilineFieldsFormat?: Record<string, string>;
  _links: { html: { href: string } };
  relations?: Array<{ rel: string; url: string; attributes?: Record<string, unknown> }>;
}
