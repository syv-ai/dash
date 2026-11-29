import { createCommentsBinding, type CommentsBinding } from './binding/commentsBinding';
import { pageZones } from './overlay/pageZones';

/** A pane's comments binding, in the page: its `extension` goes to the
 *  pane's editor controller, the rest to `useCommentLayer`. */
export function bindComments(): CommentsBinding {
  return createCommentsBinding(pageZones);
}
