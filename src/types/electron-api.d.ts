import type { IpcBridge } from '../shared/ipc';

/**
 * What the preload answers without asking main. Declared here, not in
 * `shared/ipc`, because `File` is a DOM type and `shared` also compiles for main.
 */
export interface LocalBridge {
  getPlatform: () => string;
  /** The user's home folder ('' when unknown), for showing paths with `~`. */
  getHomeDir: () => string;
  /** A dropped file's path on disk; '' for one that has none (e.g. dragged text). */
  getPathForFile: (file: File) => string;
}

/**
 * The preload bridge (`window.electronAPI`). Its IPC methods are derived from
 * the contract in `shared/ipc`: add a channel there, not here. The renderer
 * names the type through `platform` (`ElectronAPI`).
 */
type ElectronAPI = IpcBridge & LocalBridge;

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
