import { handle } from './handle';
import { z } from 'zod';
import { parseArgs } from './validate';
import { AutoUpdateService } from '@main/services/appUpdate';

export function registerAutoUpdateIpc(): void {
  handle('autoUpdate:check', () => AutoUpdateService.checkForUpdates({ source: 'user' }));
  handle('autoUpdate:download', () => AutoUpdateService.downloadUpdate());
  handle('autoUpdate:quitAndInstall', () => AutoUpdateService.quitAndInstall());
  handle('autoUpdate:getEnabled', () => ({
    success: true,
    data: AutoUpdateService.readPreference(),
  }));
  handle('autoUpdate:setEnabled', (_event, enabled: boolean) => {
    parseArgs('autoUpdate:setEnabled', z.boolean(), enabled);
    return AutoUpdateService.setEnabled(enabled);
  });
  handle('autoUpdate:getStatus', () => AutoUpdateService.getStatus());
}
