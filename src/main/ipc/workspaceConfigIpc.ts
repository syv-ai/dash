import { handle } from './handle';
import { z } from 'zod';
import { permissionModeSchema } from '@shared/schemas/task';
import {
  loadLocalTaskDefaults,
  loadSharedWorkspaceConfig,
  loadWorkspaceConfig,
  saveLocalTaskDefaults,
  writeWorkspaceConfig,
} from '@main/services/projects';
import { knownProject } from './known';

const taskDefaultsSchema = z
  .object({
    baseRef: z.string().optional(),
    permissionMode: permissionModeSchema.optional(),
    useWorktree: z.boolean().optional(),
    contextPrompt: z.string().optional(),
    dashAccess: z.boolean().optional(),
  })
  .optional();

const configSchema = z.looseObject({
  taskDefaults: taskDefaultsSchema,
  session: z.object({ appendSystemPrompt: z.string().optional() }).optional(),
});

const localTaskDefaultsSchema = z.object({
  extraArgs: z.string().optional(),
  addDirs: z.array(z.string()).optional(),
});

export function registerWorkspaceConfigIpc(): void {
  // `shared: true` reads config.json without the config.local.json overlay
  // (for editors that save back to config.json).
  handle(
    'workspaceConfig:read',
    [z.string(), z.object({ shared: z.boolean().optional() }).optional()],
    (_event, projectPath, opts) => {
      const load = opts?.shared ? loadSharedWorkspaceConfig : loadWorkspaceConfig;
      return { success: true, data: load(knownProject({ path: projectPath }).path) };
    },
  );

  handle(
    'workspaceConfig:write',
    [z.looseObject({ projectPath: z.string(), config: configSchema })],
    (_event, args) => {
      writeWorkspaceConfig(knownProject({ path: args.projectPath }).path, args.config);
      return { success: true };
    },
  );

  // The personal, local-only task defaults (`config.local.json`), alone.
  handle('workspaceConfig:readLocal', [z.string()], (_event, projectPath) => {
    return { success: true, data: loadLocalTaskDefaults(knownProject({ path: projectPath }).path) };
  });

  handle(
    'workspaceConfig:writeLocal',
    [z.looseObject({ projectPath: z.string(), defaults: localTaskDefaultsSchema })],
    async (_event, args) => {
      await saveLocalTaskDefaults(knownProject({ path: args.projectPath }).path, args.defaults);
      return { success: true };
    },
  );
}
