import { handle } from './handle';
import { z } from 'zod';
import { AutoUpdateService } from '@main/services/appUpdate';

export function registerAutoUpdateIpc(): void {
  // An empty schema list until handle()'s bare overload answers a throw: today
  // it would reject the invoke instead of answering the refusal (IpcError).
  handle('autoUpdate:check', [], async () => {
    await AutoUpdateService.checkForUpdates({ source: 'user' });
    return { success: true };
  });
  handle('autoUpdate:quitAndInstall', [], () => {
    AutoUpdateService.quitAndInstall();
    return { success: true };
  });
  handle('autoUpdate:getEnabled', () => ({
    success: true,
    data: AutoUpdateService.readPreference(),
  }));
  handle('autoUpdate:setEnabled', [z.boolean()], (_event, enabled) => {
    AutoUpdateService.setEnabled(enabled);
    return { success: true };
  });
}
