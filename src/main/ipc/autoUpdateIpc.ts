import { autoUpdateContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { autoUpdateService } from '@main/services/appUpdate';

export function registerAutoUpdateIpc(): void {
  implement(autoUpdateContract, {
    'autoUpdate:check': () => autoUpdateService.checkForUpdates({ source: 'user' }),
    'autoUpdate:quitAndInstall': () => autoUpdateService.quitAndInstall(),
    'autoUpdate:getEnabled': () => autoUpdateService.readPreference(),
    'autoUpdate:setEnabled': (_event, enabled) => autoUpdateService.setEnabled(enabled),
  });
}
