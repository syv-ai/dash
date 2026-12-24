import type { StoreModule } from '@renderer/platform';
import { installIssueForgeLists, installPageStepBack } from './issueStore';

/** The issues boot module: the Issues view's listings kept in step with the
 *  project's forge connection, as the PR lists are, and its page within the
 *  listing's end. */
export const issuesModule: StoreModule = {
  name: 'issues',
  after: ['projects'],
  init({ add }) {
    add(installIssueForgeLists());
    add(installPageStepBack());
  },
};
