import type { IpcResponse } from '../../types';
import type { Direct } from '../contract';

/** The wizards that author `.dash/` config (ports), shown as a toast. */
export interface WizardInvoke {
  'wizard:requestStart': Direct<
    'requestWizard',
    [
      payload: {
        featureId: string;
        taskId: string;
        projectId: string;
        taskName: string;
        projectName: string;
        cwd: string;
        /** User explicitly picked the wizard — bypass the dismissed/relevance gates. */ force?: boolean;
      },
    ],
    IpcResponse<{ started: boolean; reason?: string }>
  >;
  'wizard:active': Direct<
    'wizardActive',
    [q: { featureId: string; taskId: string }],
    IpcResponse<boolean>
  >;
  'wizard:completed': Direct<
    'wizardCompleted',
    [q: { featureId: string; cwd: string }],
    IpcResponse<boolean>
  >;
}
