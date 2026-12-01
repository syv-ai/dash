import { AutoUpdateService } from './AutoUpdateService';

export { AutoUpdateService } from './AutoUpdateService';
export { displayVersion } from './displayVersion';

/** Stop the update checks and drop the updater's listeners (quit). */
export function disposeAppUpdate(): void {
  AutoUpdateService.cleanup();
}
