import type { ControlInfo } from '@shared/types';
import type { LinkOpener } from '@main/utils/linkOpener';

/** The control API (`control/index.ts`), which ipc may not import; main.ts passes it. */
export interface ControlPort {
  setOrchestratorAccess(enabled: boolean): Promise<void>;
  controlInfo(): Promise<ControlInfo>;
}

/** Main's one link opener, which main.ts builds with what it reaches (the DB, the windows). */
export type LinksPort = Pick<LinkOpener, 'open' | 'confirm' | 'openWeb' | 'setSettings'>;
