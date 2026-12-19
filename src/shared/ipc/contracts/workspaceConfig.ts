import { z } from 'zod';
import { permissionModeSchema } from '../../schemas/task';
import type { LocalTaskDefaults, WorkspaceConfig } from '../../workspaceConfig';
import { invoke, returns, type DomainContract } from './define';

/** Only taskDefaults and session are written; other keys pass, and the local-only defaults are dropped. */
const configSchema: z.ZodType<WorkspaceConfig, WorkspaceConfig> = z.looseObject({
  taskDefaults: z
    .object({
      baseRef: z.string().optional(),
      permissionMode: permissionModeSchema.optional(),
      useWorktree: z.boolean().optional(),
      contextPrompt: z.string().optional(),
      dashAccess: z.boolean().optional(),
    })
    .optional(),
  session: z.object({ appendSystemPrompt: z.string().optional() }).optional(),
});

const localTaskDefaultsSchema = z.object({
  extraArgs: z.string().optional(),
  addDirs: z.array(z.string()).optional(),
}) satisfies z.ZodType<LocalTaskDefaults>;

/** A project's `.dash/config.json` workspace config and its local-only task defaults, by the project's path. */
export const workspaceConfigContract = {
  /** Merged config (config.json and config.local.json); `shared` reads config.json alone, for editors that
   *  save back to it, and fails (rather than answer null, as for no file) for one that isn't a JSON object. */
  'workspaceConfig:read': invoke(
    [z.string(), z.object({ shared: z.boolean().optional() }).optional()],
    returns<WorkspaceConfig | null>(),
  ),
  /** Fails, writing nothing, over a config.json that isn't a JSON object. */
  'workspaceConfig:write': invoke([z.object({ projectPath: z.string(), config: configSchema })]),
  /** `.dash/config.local.json`'s local-only task defaults alone; fails for a file that isn't a JSON object. */
  'workspaceConfig:readLocal': invoke([z.string()], returns<LocalTaskDefaults>()),
  /** Set them, keeping the file's other keys (failing over one that isn't a JSON object);
   *  Dash keeps the file out of git. */
  'workspaceConfig:writeLocal': invoke([
    z.object({ projectPath: z.string(), defaults: localTaskDefaultsSchema }),
  ]),
} satisfies DomainContract<'workspaceConfig'>;
