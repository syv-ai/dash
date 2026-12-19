import { autoUpdateService } from './AutoUpdateService';

export { autoUpdateService } from './AutoUpdateService';
export { displayVersion } from './displayVersion';

/** Stop the update checks and drop the updater's listeners (quit). */
export function disposeAppUpdate(): void {
  autoUpdateService.dispose();
}
