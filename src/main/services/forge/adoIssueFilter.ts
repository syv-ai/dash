import { ADO_CLOSED_STATES, type IssueFilter, type PersonFilter } from '@shared/issues';
import { wiqlList, wiqlString } from './adoApi';

/** Work item types and the states that end an item of any of them. */
export interface EndedStates {
  types: readonly string[];
  states: readonly string[];
}

/**
 * The WIQL conditions a work item meets to pass `filter`, together at most
 * about `maxChars` long. `ended`: the states that end an item, by its type;
 * none where the project's process can't be read.
 */
export function adoFilterConditions(
  { state, assignee, author, labels, kind }: IssueFilter,
  ended: readonly EndedStates[],
  maxChars: number,
): string[] {
  const conditions = [
    ...personCondition('System.AssignedTo', assignee),
    ...personCondition('System.CreatedBy', author),
    ...labels.map((label) => `[System.Tags] CONTAINS ${wiqlString(label)}`),
    ...(kind === null ? [] : [`[System.WorkItemType] = ${wiqlString(kind)}`]),
  ];
  if (state === 'all') return conditions;
  const room = maxChars - conditions.join(' AND ').length;
  return [stateCondition(state, ended, room), ...conditions];
}

function personCondition(field: string, person: PersonFilter): string[] {
  if (person === 'anyone') return [];
  if (person === 'me') return [`[${field}] = @Me`];
  return [`[${field}] = ${wiqlString(person === 'none' ? '' : person.name)}`];
}

/**
 * The WIQL for a work item still open, or for one that isn't, each the other's
 * opposite. Open is in no state that ends an item of its own type (`ended`),
 * as another type can still work in a state of that name. `ADO_CLOSED_STATES`
 * end the items of a type `ended` doesn't name, and all of them where naming
 * every type makes the condition longer than `room`.
 */
function stateCondition(
  state: 'open' | 'closed',
  ended: readonly EndedStates[],
  room: number,
): string {
  const closedNames = wiqlList(ADO_CLOSED_STATES);
  const openByName = `[System.State] NOT IN ${closedNames}`;
  const closedByName = `[System.State] IN ${closedNames}`;
  const named = wiqlList(ended.flatMap(({ types }) => types));
  const open = [
    ...ended.map(
      ({ types, states }) =>
        `([System.WorkItemType] NOT IN ${wiqlList(types)} OR [System.State] NOT IN ${wiqlList(states)})`,
    ),
    `([System.WorkItemType] IN ${named} OR ${openByName})`,
  ].join(' AND ');
  // Measured on the open one for both, so they stay opposites at the limit.
  const byType = ended.length > 0 && open.length <= room;
  if (state === 'open') return byType ? open : openByName;
  if (!byType) return closedByName;
  const closed = [
    ...ended.map(
      ({ types, states }) =>
        `([System.WorkItemType] IN ${wiqlList(types)} AND [System.State] IN ${wiqlList(states)})`,
    ),
    `([System.WorkItemType] NOT IN ${named} AND ${closedByName})`,
  ].join(' OR ');
  return `(${closed})`;
}
