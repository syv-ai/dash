// Browser-only, no component: it types into the task's terminal.
export { sendComments } from './sendComments';
// A pane's comments on its Monaco widget, and the page its view zones measure in.
export { bindComments } from './bindComments';
export type { CommentsBinding } from './binding/commentsBinding';
export { pageZones } from './overlay/pageZones';
export type { ZoneDeps } from './overlay/viewzones';
