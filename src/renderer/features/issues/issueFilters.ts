/** How the person narrows each project's Issues view, kept across runs: it says
 *  how they read that backlog, so every task of the project opens on it. */
import { create } from 'zustand';
import { DEFAULT_ISSUE_FILTER, type IssueFilter, type PersonFilter } from '@shared/issues';
import { storage, type StorageKey } from '@renderer/platform';
import type { IssueKind } from './issueRows';
import { forgetPages } from './issueStore';

type FilterByProject = Record<string, IssueFilter>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

function storedPerson(value: unknown): PersonFilter {
  if (value === 'me' || value === 'none') return value;
  return isObject(value) && isText(value.name) ? { name: value.name } : 'anyone';
}

/** A filter as stored, each part that doesn't read back on its default. */
function storedFilter(value: unknown): IssueFilter {
  const saved = isObject(value) ? value : {};
  return {
    state: saved.state === 'closed' || saved.state === 'all' ? saved.state : 'open',
    assignee: storedPerson(saved.assignee),
    author: storedPerson(saved.author),
    labels: Array.isArray(saved.labels) ? saved.labels.filter(isText) : [],
    kind: isText(saved.kind) ? saved.kind : null,
  };
}

const FILTERS: StorageKey<FilterByProject> = {
  name: 'dash:issue-filters',
  decode: (raw) => {
    const saved: unknown = raw === null ? null : JSON.parse(raw);
    if (!isObject(saved)) return {};
    return Object.fromEntries(Object.entries(saved).map(([id, f]) => [id, storedFilter(f)]));
  },
  encode: (filters) => JSON.stringify(filters),
};

interface IssueFiltersState {
  /** Only the projects whose filter is off its default. */
  byProject: Readonly<FilterByProject>;
}

export const useIssueFilters = create<IssueFiltersState>(() => ({ byProject: {} }));

/** Take up the filters kept from the last run. */
export function loadIssueFilters(): void {
  useIssueFilters.setState({ byProject: storage.get(FILTERS) });
}

export const issueFilterOf = (s: IssueFiltersState, projectId: string): IssueFilter =>
  s.byProject[projectId] ?? DEFAULT_ISSUE_FILTER;

const unnamed = (person: PersonFilter): PersonFilter =>
  typeof person === 'string' ? person : 'anyone';

/** `filter` without what a project's forge can't be asked for, kept from when
 *  its remote was on the other: a type on GitHub, a person by name on Azure DevOps. */
export const filterFor = (kind: IssueKind, filter: IssueFilter): IssueFilter =>
  kind === 'issues'
    ? { ...filter, kind: null }
    : { ...filter, assignee: unnamed(filter.assignee), author: unnamed(filter.author) };

/** Set the project's filter, and keep it. Its listing starts over, on the first page. */
export function setIssueFilter(projectId: string, filter: IssueFilter): void {
  const byProject = { ...useIssueFilters.getState().byProject, [projectId]: filter };
  if (filterCount(filter) === 0) delete byProject[projectId];
  forgetPages(projectId);
  useIssueFilters.setState({ byProject });
  storage.set(FILTERS, byProject);
}

/** Every part of the project's filter back on its default. */
export const clearIssueFilter = (projectId: string): void =>
  setIssueFilter(projectId, DEFAULT_ISSUE_FILTER);

/** How many parts of the filter are off their default. */
export function filterCount({ state, assignee, author, labels, kind }: IssueFilter): number {
  return [
    state !== 'open',
    assignee !== 'anyone',
    author !== 'anyone',
    labels.length > 0,
    kind !== null,
  ].filter(Boolean).length;
}

/** A person as a menu's row names them, by a value of their own: a login can be "me". */
export interface PersonChoice {
  value: string;
  label: string;
}

const CHOICES = { anyone: 'Anyone', me: 'Me', none: 'No one' } as const;

export function personChoice(person: PersonFilter): PersonChoice {
  return typeof person === 'string'
    ? { value: person, label: CHOICES[person] }
    : { value: `@${person.name}`, label: person.name };
}

/** The person a `PersonChoice`'s value stands for. */
export const personOf = (value: string): PersonFilter =>
  value.startsWith('@') ? { name: value.slice(1) } : (value as keyof typeof CHOICES);
