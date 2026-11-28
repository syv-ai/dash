import { bus, toast, type StoreModule } from '@renderer/platform';
import { celebrateBillions } from './billion';
import { showHeldNotices } from './heldNotices';
import { offerMergedPrs } from './mergedPr';
import { offerReleaseNotes } from './releaseNotesToast';
import { offerReviewComments } from './reviewComments';
import { warnSharedFolders } from './sharedFolder';
import { alertThresholds } from './thresholds';

/** Every toast a store or main raises on its own (the ports wizard's: `wizardToastsModule`). */
export const notificationsModule: StoreModule = {
  name: 'notifications',
  after: ['settings', 'runtime', 'projects', 'git', 'review'],
  init({ add }) {
    add(bus.on('app:toast', toast.fromMain));
    add(showHeldNotices());
    add(offerReleaseNotes());
    add(offerMergedPrs());
    add(offerReviewComments());
    add(celebrateBillions());
    add(warnSharedFolders());
    add(alertThresholds());
  },
};
