import type { AppMenuModel } from '@shared/appMenu';
import type { ControlInfo } from '@shared/control';
import type { LinkOpener } from '@main/utils/linkOpener';

/** The control API (`control/index.ts`), which ipc may not import; main.ts passes it. */
export interface ControlPort {
  setOrchestratorAccess(enabled: boolean): Promise<void>;
  setOrchestratorEnabled(enabled: boolean): Promise<void>;
  controlInfo(): Promise<ControlInfo>;
  /** The person's Allow / Deny for the access prompt `id`. */
  answerOrchestratorAccess(answer: { id: string; allowed: boolean }): Promise<void>;
}

/** The app menu (`main/menu.ts`), which ipc may not import; main.ts passes it. */
export interface MenuPort {
  setAppMenu(model: AppMenuModel): void;
}

/** Main's one link opener, which main.ts builds with what it reaches (the DB, the windows). */
export type LinksPort = Pick<LinkOpener, 'open' | 'confirm' | 'openWeb' | 'setSettings'>;

/** The conversations on screen, which the settings turn on without knowing the view. */
export interface ConversationsPort {
  /** Conversations are shown again: attach what has no session. */
  reopenAll(): void;
}
