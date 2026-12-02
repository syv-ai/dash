import type { IpcResponse } from '../../ipcResponse';
import type { AddTabOpts, Tab } from '../../drawerTabs';
import type { Invoke } from '../contract';

/** Per-task drawer tab state, owned by the main process. */
export interface DrawerTabsInvoke {
  'drawerTabs:list': Invoke<'drawerTabsList', [taskId: string], IpcResponse<Tab[]>>;
  'drawerTabs:getActive': Invoke<
    'drawerTabsGetActive',
    [taskId: string],
    IpcResponse<string | null>
  >;
  'drawerTabs:add': Invoke<'drawerTabsAdd', [taskId: string, opts: AddTabOpts], IpcResponse<Tab>>;
  /** Adds the task's first shell tab unless it has one; the tab added, or null. */
  'drawerTabs:ensureShell': Invoke<
    'drawerTabsEnsureShell',
    [taskId: string, opts: { id: string; label: string }],
    IpcResponse<Tab | null>
  >;
  'drawerTabs:close': Invoke<'drawerTabsClose', [tabId: string], IpcResponse<void>>;
  'drawerTabs:setActive': Invoke<
    'drawerTabsSetActive',
    [taskId: string, tabId: string],
    IpcResponse<void>
  >;
}
