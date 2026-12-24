import { z } from 'zod';
import { ISSUE_PAGE_MAX, type IssueDetail, type IssuePage } from '../../issues';
import { invoke, returns, type DomainContract } from './define';

const issueId = z.number().int().positive();

/** A project's GitHub issues or Azure DevOps work items (whichever forge its
 *  remote is on), for the task sidebar's Issues view. A failed read answers
 *  the PR listings' codes (`connectionNeededFor`). */
export const issueContract = {
  /** A page (from 1) of the project's open issues, or of those matching `query`. */
  'issue:list': invoke(
    [
      z.object({
        projectId: z.string(),
        query: z.string(),
        page: z.number().int().min(1).max(ISSUE_PAGE_MAX),
      }),
    ],
    returns<IssuePage>(),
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
