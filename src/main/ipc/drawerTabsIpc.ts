import { handle } from './handle';
import { sendTo } from '@main/utils/broadcast';
import { z } from 'zod';
import { initDrawerTabsService } from '@main/services/session';

const tabKindSchema = z.enum(['shell', 'tui', 'service']);

const addTabOptsSchema = z.looseObject({
  kind: tabKindSchema,
  label: z.string().optional(),
  featureId: z.string().optional(),
  id: z.string().optional(),
});

const bulkUpsertEntrySchema = z.looseObject({
  taskId: z.string(),
  tabs: z.array(
    z.looseObject({
      id: z.string(),
      kind: tabKindSchema,
      label: z.string(),
      position: z.number(),
    }),
  ),
  activeTabId: z.string().nullable(),
});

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

  handle('drawerTabs:bulkUpsert', [z.array(bulkUpsertEntrySchema)], (_e, entries) => {
    svc.bulkUpsert(entries);
    return { success: true as const };
  });

  // Push-channel: renderer calls drawerTabs:subscribe(taskId); main forwards
  // every onChange for that task back as 'drawerTabs:changed'. Multiple
  // BrowserWindows / WebContents may subscribe simultaneously.
  const subscriptions = new Map<string, () => void>(); // key = `${webContentsId}:${taskId}`

  handle('drawerTabs:subscribe', [z.string()], (e, taskId) => {
    const key = `${e.sender.id}:${taskId}`;
    if (subscriptions.has(key)) return { success: true as const };
    // sendTo skips a destroyed sender itself.
    const unsub = svc.onChange(taskId, (tid) => sendTo(e.sender, 'drawerTabs:changed', tid));
    subscriptions.set(key, unsub);
    return { success: true as const };
  });

  handle('drawerTabs:unsubscribe', [z.string()], (e, taskId) => {
    const key = `${e.sender.id}:${taskId}`;
    const unsub = subscriptions.get(key);
    if (unsub) {
      unsub();
      subscriptions.delete(key);
    }
    return { success: true as const };
  });
}
