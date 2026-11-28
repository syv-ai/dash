import type { IpcResponse } from '../../types';
import type { AddTabOpts, BulkUpsertEntry, Tab } from '../../drawerTabs';
import type { Direct } from '../contract';

/** Per-task drawer tab state, owned by the main process. */
export interface DrawerTabsInvoke {
  'drawerTabs:list': Direct<'drawerTabsList', [taskId: string], IpcResponse<Tab[]>>;
  'drawerTabs:getActive': Direct<
    'drawerTabsGetActive',
    [taskId: string],
    IpcResponse<string | null>
  >;
  'drawerTabs:add': Direct<'drawerTabsAdd', [taskId: string, opts: AddTabOpts], IpcResponse<Tab>>;
  /** Adds the task's first shell tab unless it has one; the tab added, or null. */
  'drawerTabs:ensureShell': Direct<
    'drawerTabsEnsureShell',
    [taskId: string, opts: { id: string; label: string }],
    IpcResponse<Tab | null>
  >;
  'drawerTabs:close': Direct<'drawerTabsClose', [tabId: string], IpcResponse<void>>;
  'drawerTabs:setActive': Direct<
    'drawerTabsSetActive',
    [taskId: string, tabId: string],
    IpcResponse<void>
  >;
  'drawerTabs:bulkUpsert': Direct<
    'drawerTabsBulkUpsert',
    [entries: BulkUpsertEntry[]],
    IpcResponse<void>
  >;
  'drawerTabs:subscribe': Direct<'drawerTabsSubscribe', [taskId: string], IpcResponse<void>>;
  'drawerTabs:unsubscribe': Direct<'drawerTabsUnsubscribe', [taskId: string], IpcResponse<void>>;
}
