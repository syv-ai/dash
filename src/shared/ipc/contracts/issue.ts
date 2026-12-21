import { z } from 'zod';
import type { IssueDetail, IssueSummary } from '../../issues';
import { invoke, returns, type DomainContract } from './define';

const issueId = z.number().int().positive();

/** A project's GitHub issues or Azure DevOps work items (whichever forge its
 *  remote is on), for the task sidebar's Issues view. A failed read answers
 *  the PR listings' codes (`connectionNeededFor`). */
export const issueContract = {
  /** The project's open issues, or those matching `query`: at most 20, most recent first. */
  'issue:list': invoke(
    [z.object({ projectId: z.string(), query: z.string() })],
    returns<IssueSummary[]>(),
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
