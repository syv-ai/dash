import { bus, setLinkHandler, type StoreModule } from '@renderer/platform';
import { openLink } from './openLink';

/** Sets the `openLink` port, and opens the links a page sent to a new window (`links:incoming`). */
export const linksModule: StoreModule = {
  name: 'links',
  after: ['settings', 'projects', 'editor'],
  init({ add }) {
    setLinkHandler(openLink);
    add(() => setLinkHandler(null));
    add(bus.on('links:incoming', ({ url }) => void openLink(url)));
  },
};
