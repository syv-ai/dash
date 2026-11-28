import type { StoreModule } from '../../platform';
import { restoreTreeCollapsed } from '../../stores/editorTabsStore';
import { installShowRequests } from './showFile';

/** The editor's boot module: the stored fold of its list column, and main's show-file requests. */
export const editorModule: StoreModule = {
  name: 'editor',
  after: ['projects'],
  init({ add }) {
    restoreTreeCollapsed();
    add(installShowRequests());
  },
};
