import type { StoreModule } from '@renderer/platform';
import { loadIssueFilters } from './issueFilters';
import { installIssueForgeLists } from './issueStore';

/** The issues boot module: the filters kept from the last run, and the
 *  Issues view's listings kept in step with the project's forge connection, as
 *  the PR lists are. */
export const issuesModule: StoreModule = {
  name: 'issues',
  after: ['projects'],
  init({ add }) {
    loadIssueFilters();
    add(installIssueForgeLists());
  },
};
