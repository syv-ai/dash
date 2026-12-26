import { z } from 'zod';
import { COMMAND_PRIORITIES } from '../../commandPriority';
import type { LinkSettings } from '../../links';
import type { MainSettings, MainSettingsPatch } from '../../mainSettings';
import { taskEffortSchema } from '../../schemas/task';
import { ORCHESTRATOR_PROMPT_MAX } from '../../orchestrator';
import { MEMORY_WARNING_MAX_GB, MEMORY_WARNING_MIN_GB } from '../../systemHealth';
import { send, type DomainContract } from './define';

/** Each setting's value, parsed on its own so a malformed one drops only itself. */
export const mainSettingSchemas = {
  desktopNotification: z.boolean(),
  commitAttribution: z.string().nullable(),
  claudeEnvVars: z.record(z.string(), z.string()),
  syncShellEnv: z.boolean(),
  defaultEffort: taskEffortSchema.nullable(),
  stopSessionsOnQuit: z.boolean(),
  showConversation: z.boolean(),
  isDark: z.boolean(),
  themeSource: z.enum(['system', 'light', 'dark']),
  orchestratorAccess: z.boolean(),
  orchestratorEnabled: z.boolean(),
  orchestratorPrompt: z.string().max(ORCHESTRATOR_PROMPT_MAX).nullable(),
  systemHealth: z.object({
    alerts: z.boolean(),
    indicator: z.boolean(),
    thresholdGb: z.number().min(MEMORY_WARNING_MIN_GB).max(MEMORY_WARNING_MAX_GB),
  }),
  commandPriority: z.enum(COMMAND_PRIORITIES),
  // Any object: the opener's sanitiser is the one rule, and drops an entry it
  // refuses rather than the whole setting.
  links: z.custom<LinkSettings>(
    (raw) => typeof raw === 'object' && raw !== null && !Array.isArray(raw),
    'not an object',
  ),
} satisfies { [K in keyof MainSettings]: z.ZodType<MainSettings[K]> };

/** Unknown keys dropped, each value left for its own schema in `mainSettingSchemas`. */
type RawPatch = { [K in keyof MainSettings]?: unknown };

// Built from the schemas' keys, which zod cannot type: the caller sends a patch,
// the handler gets each value unparsed.
const patchSchema = z
  .object(Object.fromEntries(Object.keys(mainSettingSchemas).map((key) => [key, z.unknown()])))
  .partial() as unknown as z.ZodType<RawPatch, MainSettingsPatch>;

export const settingsContract = {
  /** One setting main acts on, as the renderer changes it (`MainSettings`). */
  'settings:push': send([patchSchema]),
} satisfies DomainContract<'settings'>;
