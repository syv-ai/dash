import { z } from 'zod';
import type { AddTabOpts, Tab } from '../../drawerTabs';
import { invoke, returns, type DomainContract } from './define';

const taskId = z.string();
const tabBase = { label: z.string().optional(), featureId: z.string().optional() };

const addTabOptsSchema: z.ZodType<AddTabOpts, AddTabOpts> = z.union([
  z.object({ ...tabBase, kind: z.literal('shell'), id: z.string().optional() }),
  z.object({ ...tabBase, kind: z.literal('service'), id: z.string() }),
]);

/** Per-task drawer tab state, owned by the main process. */
export const drawerTabsContract = {
  'drawerTabs:list': invoke([taskId], returns<Tab[]>()),
  'drawerTabs:getActive': invoke([taskId], returns<string | null>()),
  'drawerTabs:add': invoke([taskId, addTabOptsSchema], returns<Tab>()),
  /** Adds the task's first shell tab unless it has one; the tab added, or null. */
  'drawerTabs:ensureShell': invoke(
    [taskId, z.object({ id: z.string(), label: z.string() })],
    returns<Tab | null>(),
  ),
  'drawerTabs:close': invoke([z.string()]),
  'drawerTabs:setActive': invoke([taskId, z.string()]),
} satisfies DomainContract<'drawerTabs'>;
