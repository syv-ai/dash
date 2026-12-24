import { bus, toast, type StoreModule } from '@renderer/platform';
import { celebrateBillions } from './billion';
import { showHeldNotices } from './heldNotices';
import { offerMergedPrs } from './mergedPr';
import { showRemoteControlNotices } from './remoteControlNotices';
import { offerReviewComments } from './reviewComments';
import { warnSharedFolders } from './sharedFolder';
import { alertThresholds } from './thresholds';
import { playSounds } from './sounds';
import { offerWhatsNew } from './whatsNew';

/** Every toast a store or main raises on its own, but the ports wizard's (ports' `wizardToastsModule`), and the sounds. */
export const notificationsModule: StoreModule = {
  name: 'notifications',
  after: ['settings', 'projects', 'runtime', 'tokenStats', 'git', 'review'],
  init({ add }) {
    add(bus.on('app:toast', toast.fromMain));
    add(showHeldNotices());
    add(showRemoteControlNotices());
    add(offerWhatsNew());
    add(offerMergedPrs());
    add(offerReviewComments());
    add(celebrateBillions());
    add(warnSharedFolders());
    add(alertThresholds());
    add(playSounds());
  },
};
