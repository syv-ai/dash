import { issuePromptContext, issueReference, type IssueRef } from '@shared/issues';
import { typeIntoTask } from '@renderer/features/terminal/browser';
import { request, toast } from '@renderer/platform';
import { issueText } from './issueStore';

/** The task an item's actions act for: its session, its project's forge. */
export interface IssueTask {
  id: string;
  projectId: string;
}

/** Put the item's `#id` in the task's prompt, a space after it for what the person types next. */
export function referenceIssue(task: IssueTask, ref: IssueRef): Promise<boolean> {
  return typeIntoTask(task.id, `${issueReference(ref)} `);
}

/** Put the item's text (`issuePromptContext`) in the task's prompt, read first if Dash has none. */
export async function addIssueToPrompt(task: IssueTask, ref: IssueRef): Promise<void> {
  let text: string;
  try {
    text = issuePromptContext(await issueText({ projectId: task.projectId, id: ref.id }));
  } catch (error) {
    toast.failure(`Could not read ${issueReference(ref)}`, error);
    return;
  }
  await typeIntoTask(task.id, text);
}

/** Link the item to the task. Main reads it from the forge; the task's links
 *  arrive with its `task:changed`. */
export async function linkIssue(task: IssueTask, ref: IssueRef): Promise<void> {
  try {
    await request('issue:link', { taskId: task.id, id: ref.id });
  } catch (error) {
    toast.failure(`Could not link ${issueReference(ref)} to the task`, error);
  }
}
