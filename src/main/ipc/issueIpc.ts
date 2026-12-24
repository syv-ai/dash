import { issueContract } from '@shared/ipc/contracts';
import { getIssue, getIssueFilterOptions, getLinkedIssue, listIssues } from '@main/services/forge';
import { linkTaskItems } from '@main/services/tasks';
import { implement } from './implement';
import { knownProject, knownTask } from './known';

/** A project's issues or work items, and linking one to a task. */
export function registerIssueIpc(): void {
  implement(issueContract, {
    'issue:list': (_e, { projectId, ...ask }) => listIssues(knownProject({ id: projectId }), ask),
    'issue:filterOptions': (_e, args) =>
      getIssueFilterOptions(knownProject({ id: args.projectId })),
    'issue:get': (_e, args) => getIssue(knownProject({ id: args.projectId }), args.id),
    'issue:link': async (_e, args) => {
      const task = knownTask(args.taskId);
      const item = await getLinkedIssue(knownProject({ id: task.projectId }), args.id);
      linkTaskItems(task.id, [item]);
    },
  });
}
