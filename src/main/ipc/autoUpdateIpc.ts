import { autoUpdateContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { AutoUpdateService } from '@main/services/appUpdate';

export function registerAutoUpdateIpc(): void {
  implement(autoUpdateContract, {
    'autoUpdate:check': () => AutoUpdateService.checkForUpdates({ source: 'user' }),
    'autoUpdate:quitAndInstall': () => AutoUpdateService.quitAndInstall(),
    'autoUpdate:getEnabled': () => AutoUpdateService.readPreference(),
    'autoUpdate:setEnabled': (_event, enabled) => AutoUpdateService.setEnabled(enabled),
  });
}
