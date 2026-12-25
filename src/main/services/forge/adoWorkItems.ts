import { caught, caughtAs, caughtParts } from '@shared/caught';
import type { AzureDevOpsWorkItem } from '@shared/ado';
import {
  ADO_CLOSED_STATES,
  DEFAULT_ISSUE_FILTER,
  ISSUE_LIST_LIMIT,
  ISSUE_PAGE_SIZE,
  ISSUE_RESULT_CAP,
  type IssueAsk,
  type IssueComment,
  type IssueDetail,
  type IssueFilterOptions,
  type IssuePage,
  type IssuePhase,
  type IssuePr,
  type IssueSummary,
} from '@shared/issues';
import { trimEnd } from '@shared/trimChars';
import {
  API_VERSION,
  adoProjectSegment,
  adoRequest,
  identityName,
  isMarkdown,
  listedWorkItem,
  listedWorkItems,
  readAdoWorkItem,
  readAdoWorkItems,
  searchAdoWorkItemIds,
  workItemText,
  type AdoAccess,
  type RawWorkItem,
} from './adoApi';
import { adoFilterConditions, type EndedStates } from './adoIssueFilter';
import { forgeColor } from './forgeColor';
import { adoTextAsMarkdown } from './htmlToMarkdown';

/** How many of a work item's comments a detail carries: the newest. */
const COMMENTS_SHOWN = 50;

/** The longest a listing's conditions get: Azure DevOps refuses a query over
 *  32,000 characters, the rest of ours included. */
const MAX_CONDITION_CHARS = 30_000;

/** A page of the project's work items a filter and a query let through, newest first.
 *  Azure DevOps answers a query with the ids alone, all at once: the page is a cut of them. */
export async function listAdoWorkItems(
  config: AdoAccess,
  { query, filter, page }: IssueAsk,
): Promise<IssuePage> {
  const states = await projectStates(config);
  const found = await searchAdoWorkItemIds(config, query, {
    conditions: adoFilterConditions(
      filter,
      states?.ended ?? [],
      MAX_CONDITION_CHARS - query.length,
    ),
    newestBy: 'System.CreatedDate',
    // One past the cap, which says whether there are more.
    top: ISSUE_RESULT_CAP + 1,
  });
  const reached = found.slice(0, ISSUE_RESULT_CAP);
  const ids = reached.slice((page - 1) * ISSUE_PAGE_SIZE, page * ISSUE_PAGE_SIZE);
  const items = ids.length === 0 ? [] : await readAdoWorkItems(config, ids);
  return {
    issues: items.map((raw) => workItemSummary(raw, config, states)),
    total: reached.length,
    capped: found.length > reached.length,
  };
}

/** The work items matching `query` whatever their state, or for `''` the open
 *  ones, as the Issues view's own listing tells them; the last changed first. */
export async function searchAdoWorkItems(
  config: AdoAccess,
  query: string,
): Promise<AzureDevOpsWorkItem[]> {
  const conditions = query.trim()
    ? []
    : adoFilterConditions(
        DEFAULT_ISSUE_FILTER,
        (await projectStates(config))?.ended ?? [],
        MAX_CONDITION_CHARS,
      );
  const ids = await searchAdoWorkItemIds(config, query, {
    conditions,
    newestBy: 'System.ChangedDate',
    top: ISSUE_LIST_LIMIT,
  });
  return ids.length === 0 ? [] : listedWorkItems(config, ids);
}

/** What the project's work items can be filtered by: its tags and its types,
 *  either offered where only the other can't be read. Azure DevOps has no list
 *  of the people in a project's work items. */
export async function readAdoIssueFilterOptions(config: AdoAccess): Promise<IssueFilterOptions> {
  const [tags, states] = await Promise.allSettled([
    adoRequest(config, `${adoProjectSegment(config)}/_apis/wit/tags`) as Promise<{
      value: { name: string }[];
    }>,
    readProjectStates(config),
  ]);
  caughtParts('adoWorkItems.filterOptions', [tags, states]);
  if (tags.status === 'rejected' && states.status === 'rejected') throw tags.reason;
  const byName = (a: string, b: string) => a.localeCompare(b);
  return {
    labels: (tags.status === 'fulfilled' ? tags.value.value : [])
      .map(({ name }) => name)
      // WIQL reads one that starts with @ as a macro, so no query can ask for it.
      .filter((name) => !name.startsWith('@'))
      .sort(byName)
      .map((name) => ({ name, color: null })),
    people: [],
    kinds: (states.status === 'fulfilled' ? [...states.value.byType.keys()] : []).sort(byName),
    ...(tags.status === 'rejected' && { failed: { labels: (tags.reason as Error).message } }),
    ...(states.status === 'rejected' && { failed: { kinds: (states.reason as Error).message } }),
  };
}

/** A work item with its text in Markdown and its newest comments, oldest first. */
export async function getAdoWorkItemDetail(config: AdoAccess, id: number): Promise<IssueDetail> {
  const states = projectStates(config);
  const [item, page] = await Promise.allSettled([
    readAdoWorkItem(config, id),
    adoRequest(
      config,
      `${adoProjectSegment(config)}/_apis/wit/workItems/${id}/comments?$top=${COMMENTS_SHOWN}&order=desc`,
      // Work item comments exist only as a preview API.
      { apiVersion: `${API_VERSION}-preview.4` },
    ) as Promise<RawCommentPage | null>,
  ]);
  if (item.status === 'rejected') throw item.reason;
  const text = workItemText(item.value);
  caughtParts('adoWorkItems.comments', [page]);
  // The item still shows when only its comments can't be read, with none.
  const comments = page.status === 'fulfilled' ? page.value : null;
  const raw = comments?.comments ?? [];
  const sections = [
    { heading: 'Repro steps', body: text.reproSteps ?? '' },
    { heading: 'Acceptance criteria', body: text.acceptanceCriteria ?? '' },
  ].filter((section) => section.body);
  return {
    ...workItemSummary(item.value, config, await states),
    body: text.description ?? '',
    sections,
    comments: raw
      .filter((c) => !c.isDeleted)
      .map(
        (c): IssueComment => ({
          id: String(c.id ?? ''),
          author: c.createdBy?.displayName ?? '',
          createdAt: c.createdDate ?? '',
          body: adoTextAsMarkdown(c.text, isMarkdown(c.format)),
        }),
      )
      .reverse(),
    earlierComments: Math.max(0, (comments?.totalCount ?? raw.length) - raw.length),
  };
}

function workItemSummary(
  raw: RawWorkItem,
  config: AdoAccess,
  states: ProjectStates | null,
): IssueSummary {
  const { id, title, url, type, state, tags, assignedTo } = listedWorkItem(raw, config);
  const author = identityName(raw.fields['System.CreatedBy']);
  const known = states?.byType.get(type)?.get(state);
  return {
    provider: 'ado',
    id,
    title,
    url,
    state,
    phase: known?.phase ?? (ADO_CLOSED_STATES.includes(state) ? 'completed' : 'active'),
    stateColor: known?.color ?? null,
    kind: type || undefined,
    labels: (tags ?? []).map((name) => ({ name, color: null })),
    author: author ? { name: author, url: null } : null,
    assignees: assignedTo ? [{ name: assignedTo, url: null }] : [],
    createdAt: String(raw.fields['System.CreatedDate'] ?? ''),
    pullRequests: linkedPullRequests(raw, config),
  };
}

const PR_ARTIFACT = 'vstfs:///Git/PullRequestId/';

/** The PRs among a work item's relations, newest first. A relation names its PR
 *  by the ids of its project and repository, which the PR's page takes as it does names. */
function linkedPullRequests(raw: RawWorkItem, config: AdoAccess): IssuePr[] {
  const organization = trimEnd(config.organizationUrl, '/');
  return (raw.relations ?? [])
    .filter((r) => r.rel === 'ArtifactLink' && r.url.startsWith(PR_ARTIFACT))
    .map((r): IssuePr => {
      const [project, repository, number] = r.url.slice(PR_ARTIFACT.length).split(/%2f/i);
      return {
        number: Number(number),
        url: `${organization}/${project}/_git/${repository}/pullrequest/${number}`,
        state: null,
      };
    })
    .sort((a, b) => b.number - a.number);
}

/** What a project's process says of its work items' states. */
interface ProjectStates {
  /** By work item type, then by state: the same name can stand elsewhere in another type. */
  byType: ReadonlyMap<string, ReadonlyMap<string, { phase: IssuePhase; color: string | null }>>;
  /** The states that end a work item, the types that share the same ones together. */
  ended: readonly EndedStates[];
}

const CATEGORY_PHASE: Readonly<Record<string, IssuePhase>> = {
  Proposed: 'proposed',
  InProgress: 'active',
  Resolved: 'resolved',
  Completed: 'completed',
  Removed: 'dropped',
};

/** How long a project's states answer for it: a process is changed rarely. */
const STATES_TTL_MS = 10 * 60_000;

/** Per project, its states as last read: joined while in flight, reused within the TTL. */
const statesRead = new Map<string, { at: number; states: Promise<ProjectStates> }>();

/** The project's states, or null when they can't be read. */
const projectStates = (config: AdoAccess): Promise<ProjectStates | null> =>
  readProjectStates(config).catch(caughtAs('adoWorkItems.states', null));

/** The project's states; a failed read isn't kept. */
function readProjectStates(config: AdoAccess): Promise<ProjectStates> {
  const key = `${trimEnd(config.organizationUrl, '/')}/${adoProjectSegment(config)}`.toLowerCase();
  for (const [k, v] of statesRead) {
    if (Date.now() - v.at >= STATES_TTL_MS) statesRead.delete(k);
  }
  const held = statesRead.get(key);
  if (held) return held.states;
  const states = adoRequest(config, `${adoProjectSegment(config)}/_apis/wit/workitemtypes`).then(
    (answer) => statesOf((answer as { value: RawWorkItemType[] }).value),
  );
  const entry = { at: Date.now(), states };
  statesRead.set(key, entry);
  states.catch((err: unknown) => {
    caught('adoWorkItems.states', err);
    if (statesRead.get(key) === entry) statesRead.delete(key);
  });
  return states;
}

function statesOf(types: RawWorkItemType[]): ProjectStates {
  const byType = new Map(
    types.map((type) => [
      type.name,
      new Map(
        (type.states ?? []).map((state) => [
          state.name,
          {
            phase: CATEGORY_PHASE[state.category ?? ''] ?? 'active',
            color: forgeColor(state.color),
          },
        ]),
      ),
    ]),
  );
  const ended = new Map<string, { types: string[]; states: string[] }>();
  for (const [type, states] of byType) {
    const names = [...states]
      .filter(([, { phase }]) => phase === 'completed' || phase === 'dropped')
      .map(([name]) => name)
      .sort();
    // Every type has a state that ends it: one that shows none wasn't read in full.
    if (names.length === 0) continue;
    const key = JSON.stringify(names);
    const alike = ended.get(key);
    if (alike) alike.types.push(type);
    else ended.set(key, { types: [type], states: names });
  }
  return { byType, ended: [...ended.values()] };
}

interface RawWorkItemType {
  name: string;
  states?: { name: string; color?: string; category?: string }[];
}

interface RawCommentPage {
  totalCount?: number;
  comments?: Array<{
    id?: number;
    text?: string;
    /** `markdown` or `html`. */
    format?: string;
    createdBy?: { displayName?: string };
    createdDate?: string;
    isDeleted?: boolean;
  }>;
}
