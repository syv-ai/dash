import { sendTo } from '@main/utils/broadcast';
import { drawerTabsContract } from '@shared/ipc/contracts';
import { getDrawerTabs } from '@main/services/session';
import { implement } from './implement';
import type { WatchTopicDef } from './watchIpc';

/**
 * The task's tab changes, sent to the page as `drawerTabs:changed` while it holds
 * them. Keyed per page: each window needs its own feed.
 */
export const drawerTabsWatch: WatchTopicDef<'drawerTabs'> = {
  key: ({ taskId }, senderId) => `drawerTabs:${senderId}:${taskId}`,
  // sendTo skips a destroyed sender itself.
  start: ({ taskId }, sender) =>
    getDrawerTabs().onChange(taskId, (id) => sendTo(sender, 'drawerTabs:changed', { taskId: id })),
};

export function registerDrawerTabsIpc(): void {
  const svc = getDrawerTabs();

  implement(drawerTabsContract, {
    'drawerTabs:list': (_e, taskId) => svc.list(taskId),
    'drawerTabs:getActive': (_e, taskId) => svc.getActive(taskId),
    'drawerTabs:add': (_e, taskId, opts) => svc.add(taskId, opts),
    'drawerTabs:ensureShell': (_e, taskId, opts) => svc.ensureShell(taskId, opts),
    'drawerTabs:close': (_e, tabId) => svc.close(tabId),
    'drawerTabs:setActive': (_e, taskId, tabId) => svc.setActive(taskId, tabId),
  });
}
