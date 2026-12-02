import type { IpcResponse } from '../../ipcResponse';
import type { Invoke } from '../contract';

/** The wizards that author `.dash/` config (ports), shown as a toast. */
export interface WizardInvoke {
  'wizard:requestStart': Invoke<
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
  'wizard:completed': Invoke<
    'wizardCompleted',
    [q: { featureId: string; cwd: string }],
    IpcResponse<boolean>
  >;
}
