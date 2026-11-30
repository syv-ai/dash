import type { ControlInfo } from '@shared/types';

/** The control API (`control/index.ts`), which ipc may not import; main.ts passes it. */
export interface ControlPort {
  setOrchestratorAccess(enabled: boolean): Promise<void>;
  controlInfo(): Promise<ControlInfo>;
}
