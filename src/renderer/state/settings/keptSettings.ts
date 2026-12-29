import { COMMAND_PRIORITIES, DEFAULT_COMMAND_PRIORITY } from '@shared/commandPriority';
import { DEFAULT_EFFORTS } from '@shared/effort';
import { sanitizeLinkSettings } from '@shared/links';
import type { MainSettings } from '@shared/mainSettings';
import { clampMemoryWarningGb } from '@shared/systemHealth';
import { caught } from '@shared/caught';
import { os } from '@renderer/lib';
import { storage } from '@renderer/platform';
import {
  boolDefaultFalse,
  boolDefaultTrue,
  json,
  jsonParsed,
  strEnum,
  type Codec,
} from './settingsCodecs';

/*
 * What this page's storage has of the settings main keeps, from a Dash before 0.51:
 * main takes it over once (`settings:adopt`). Read only: the values stay, so that a
 * person who goes back to that Dash finds them. A new setting needs no row here. The
 * whole file goes, with main's `adopt`, once nobody comes from such a Dash.
 */

type Kept = { [K in keyof MainSettings]: [name: string, codec: Codec<MainSettings[K]>] };

const KEPT: Partial<Kept> = {
  desktopNotification: ['desktopNotification', boolDefaultFalse()],
  commitAttribution: ['commitAttribution', { decode: (raw) => raw, encode: String }],
  customClaudeEnvVars: ['customClaudeEnvVars', json<MainSettings['customClaudeEnvVars']>({})],
  syncShellEnv: ['syncShellEnv', boolDefaultFalse()],
  effortLevel: ['claudeEffortLevel', strEnum(DEFAULT_EFFORTS, 'auto')],
  stopSessionsOnQuit: ['stopSessionsOnQuit', boolDefaultFalse()],
  showConversation: ['showConversation', boolDefaultFalse()],
  orchestratorAccess: ['orchestratorAccess', boolDefaultFalse()],
  orchestratorEnabled: ['orchestratorEnabled', boolDefaultTrue()],
  orchestratorPrompt: [
    'orchestratorPrompt',
    json<string | null>(null, (v) => v === null || typeof v === 'string'),
  ],
  memoryWarning: ['memoryWarning', boolDefaultTrue()],
  memoryWarningGb: [
    'memoryWarningGb',
    {
      decode: (raw) => clampMemoryWarningGb(parseFloat(raw ?? ''), os === 'darwin'),
      encode: String,
    },
  ],
  systemHealthIcon: ['systemHealthIcon', boolDefaultTrue()],
  commandPriority: ['commandPriority', strEnum(COMMAND_PRIORITIES, DEFAULT_COMMAND_PRIORITY)],
  links: ['links', jsonParsed(sanitizeLinkSettings)],
};

/** Only what is there, so that a default isn't taken over as the person's choice; null when the storage can't be read. */
export function readKeptSettings(): Partial<MainSettings> | null {
  try {
    const found = Object.entries(KEPT).flatMap(([key, [name, codec]]) => {
      const raw = storage.readStored(name);
      return raw === null ? [] : [[key, codec.decode(raw)]];
    });
    return Object.fromEntries(found) as Partial<MainSettings>;
  } catch (err) {
    caught('settings.kept', err, 'the settings kept in this window wait for the next start');
    return null;
  }
}
