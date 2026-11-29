// Browser-only, no component: it types into the task's terminal.
export { sendComments } from './sendComments';
// The working files' comments, tracked on Monaco's models.
export { commentRangesModule } from './binding/workingRangesModule';
// A pane's comments on its Monaco widget.
export { createCommentsBinding } from './binding/commentsBinding';
export type { CommentsBinding } from './binding/commentsBinding';
