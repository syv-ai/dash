import { handle } from './handle';
import { sendTo } from '@main/utils/broadcast';
import { z } from 'zod';
import { initDrawerTabsService } from '@main/services/session';
import type { WatchTopicDef } from './watchIpc';

const tabKindSchema = z.enum(['shell', 'tui', 'service']);

const addTabOptsSchema = z.looseObject({
  kind: tabKindSchema,
  label: z.string().optional(),
  featureId: z.string().optional(),
  id: z.string().optional(),
});

/**
 * The task's tab changes, sent to the page as `drawerTabs:changed` while it holds
 * them. Keyed per page: each window needs its own feed.
 */
export const drawerTabsWatch: WatchTopicDef<'drawerTabs'> = {
  key: ({ taskId }, senderId) => `drawerTabs:${senderId}:${taskId}`,
  // sendTo skips a destroyed sender itself.
  start: ({ taskId }, sender) =>
    initDrawerTabsService().onChange(taskId, (id) => sendTo(sender, 'drawerTabs:changed', id)),
};

export function registerDrawerTabsIpc(): void {
  const svc = initDrawerTabsService();

  handle('drawerTabs:list', [z.string()], (_e, taskId) => {
    return { success: true as const, data: svc.list(taskId) };
  });

  handle('drawerTabs:getActive', [z.string()], (_e, taskId) => {
    return { success: true as const, data: svc.getActive(taskId) };
  });

  handle('drawerTabs:add', [z.string(), addTabOptsSchema], (_e, taskId, opts) => {
    return { success: true as const, data: svc.add(taskId, opts) };
  });

  handle(
    'drawerTabs:ensureShell',
    [z.string(), z.looseObject({ id: z.string(), label: z.string() })],
    (_e, taskId, opts) => {
      return { success: true as const, data: svc.ensureShell(taskId, opts) };
    },
  );

  handle('drawerTabs:close', [z.string()], (_e, tabId) => {
    svc.close(tabId);
    return { success: true as const };
  });

  handle('drawerTabs:setActive', [z.string(), z.string()], (_e, taskId, tabId) => {
    svc.setActive(taskId, tabId);
    return { success: true as const };
  });
}
