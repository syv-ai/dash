import { z } from 'zod';
import { COMMAND_PRIORITIES } from '../commandPriority';
import { DEFAULT_EFFORTS } from '../effort';
import { sanitizeLinkSettings } from '../links';
import type { MainSettings } from '../mainSettings';
import { ORCHESTRATOR_PROMPT_MAX } from '../orchestrator';
import { MEMORY_WARNING_MAX_GB, MEMORY_WARNING_MIN_GB } from '../systemHealth';

/** Each setting's value, as a window asks for it and as main reads it back from its store. */
export const mainSettingSchemas = {
  desktopNotification: z.boolean(),
  commitAttribution: z.string().nullable(),
  customClaudeEnvVars: z.record(z.string(), z.string().nullable()),
  syncShellEnv: z.boolean(),
  effortLevel: z.enum(DEFAULT_EFFORTS),
  stopSessionsOnQuit: z.boolean(),
  showConversation: z.boolean(),
  orchestratorAccess: z.boolean(),
  orchestratorEnabled: z.boolean(),
  orchestratorPrompt: z.string().max(ORCHESTRATOR_PROMPT_MAX).nullable(),
  memoryWarning: z.boolean(),
  memoryWarningGb: z.number().min(MEMORY_WARNING_MIN_GB).max(MEMORY_WARNING_MAX_GB),
  systemHealthIcon: z.boolean(),
  commandPriority: z.enum(COMMAND_PRIORITIES),
  // Any object: the sanitiser is the one rule, and drops an entry it refuses
  // rather than the whole setting.
  links: z
    .custom<
      MainSettings['links']
    >((raw) => typeof raw === 'object' && raw !== null && !Array.isArray(raw), 'not an object')
    .transform(sanitizeLinkSettings),
} satisfies { [K in keyof MainSettings]: z.ZodType<MainSettings[K], MainSettings[K]> };
