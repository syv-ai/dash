import { z } from 'zod';
import {
  ISSUE_PAGE_MAX,
  type IssueDetail,
  type IssueFilter,
  type IssueFilterOptions,
  type IssuePage,
} from '../../issues';
import { invoke, returns, type DomainContract } from './define';

const issueId = z.number().int().positive();

const person = z.union([z.enum(['anyone', 'me', 'none']), z.object({ name: z.string().min(1) })]);

const issueFilter: z.ZodType<IssueFilter, IssueFilter> = z.object({
  state: z.enum(['open', 'closed', 'all']),
  assignee: person,
  author: person,
  labels: z.array(z.string().min(1)),
  kind: z.string().min(1).nullable(),
});

/** A project's GitHub issues or Azure DevOps work items (whichever forge its
 *  remote is on), for the task sidebar's Issues view. A failed read answers
 *  the PR listings' codes (`connectionNeededFor`). */
export const issueContract = {
  /** A page (from 1) of the project's issues that `filter` lets through and `query` matches. */
  'issue:list': invoke(
    [
      z.object({
        projectId: z.string(),
        query: z.string(),
        filter: issueFilter,
        page: z.number().int().min(1).max(ISSUE_PAGE_MAX),
      }),
    ],
    returns<IssuePage>(),
  ),
  /** What the project's issues can be filtered by. */
  'issue:filterOptions': invoke(
    [z.object({ projectId: z.string() })],
    returns<IssueFilterOptions>(),
  ),
  /** One issue with its text and newest comments. */
  'issue:get': invoke([z.object({ projectId: z.string(), id: issueId })], returns<IssueDetail>()),
  /**
   * Link issue `id` of the task's project to the task, as `dashctl tasks link`
   * does. Main reads the issue itself, so no content crosses; the task's new
   * `linkedItems` arrive with its `task:changed`.
   */
  'issue:link': invoke([z.object({ taskId: z.string(), id: issueId })]),
} satisfies DomainContract<'issue'>;
