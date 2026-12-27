import {
  type Codec,
  str,
  boolDefaultTrue,
  boolDefaultFalse,
  strEnum,
  json,
  jsonParsed,
  stringSet,
  strOrUndefined,
} from './settingsCodecs';
import {
  COMMAND_PRIORITIES,
  DEFAULT_COMMAND_PRIORITY,
  type CommandPriority,
} from '@shared/commandPriority';
import {
  AUTO_SLEEP_CHOICES,
  TERMINAL_THEME_IDS,
  clampKeptReady,
  type AutoSleepAfter,
  type TerminalThemeId,
  type UsageThresholds,
} from './domains';
import { NOTIFICATION_SOUNDS, type NotificationSound } from '@renderer/platform';
import { os } from '@renderer/lib';
import { PERMISSION_MODES, TASK_MODELS, type PermissionMode, type TaskModel } from '@shared/types';
import { DEFAULT_EFFORTS, type DefaultEffort } from '@shared/effort';
import { clampMemoryWarningGb } from '@shared/systemHealth';
import { sanitizeLinkSettings, type LinkSettings } from '@shared/links';
import { decodeKeyOverrides, type KeyOverrides } from './keybindings';
import { THEME_CHOICES, type ThemeChoice } from './theme';
import { parseTabChoices, type TabChoices } from '@shared/sidebarTabs';

export type LimitCircles = 'task' | 'every';

/** Every setting settingsStore holds. */
export interface SettingsState {
  /** System follows the OS's appearance (theme.ts; features/settings' useIsDark). */
  theme: ThemeChoice;
  showTaskTokens: boolean;
  showTaskCost: boolean;
  showRateLimits: boolean;
  showUsageInline: boolean;
  /** Whose limits the task sidebar and its rail show: the task's account's, a
   *  circle per limit, or every account's, a circle each. */
  limitCircles: LimitCircles;
  /** Pace beside the limits in the task sidebar's usage row; opt-in. */
  showPace: boolean;
  /** A task's session as a conversation in place of its terminal; opt-in while it is new. */
  showConversation: boolean;
  /** The left sidebar's view: the project tree (the default) or the
   *  state-ordered task list. */
  sidebarView: 'tasks' | 'projects';
  /** The Tasks view's "Sleeping tasks" group is open. */
  sleepingTasksOpen: boolean;
  showProjectTokens: boolean;
  desktopNotification: boolean;
  syncShellEnv: boolean;
  /** `claude stop` every task session when Dash quits. Off: sessions keep
   *  running under Claude Code's supervisor and resume on the next attach. */
  stopSessionsOnQuit: boolean;
  /** Let an orchestrator outside Dash (e.g. a Holi agent) use the control API
   *  through dashctl. Off by default. */
  orchestratorAccess: boolean;
  /** Dash's own orchestrator session, at the foot of the sidebar. On by default. */
  orchestratorEnabled: boolean;
  /** The orchestrator's role, appended to its system prompt: null for Dash's
   *  own (`DEFAULT_ORCHESTRATOR_PROMPT`), '' for none. */
  orchestratorPrompt: string | null;
  notificationSound: NotificationSound;
  terminalTheme: TerminalThemeId;
  terminalFontFamily: string;
  /** "Terminals kept ready": how many recently viewed task terminals stay
   *  ready, attach client and all (see keptTerminals). Clamped to
   *  KEPT_READY_MIN..MAX. */
  terminalsKeptReady: number;
  /** Settings → Claude's Effort, Ultracode included: what a task that sets
   *  none runs at (`defaultEffortFrom`). */
  effortLevel: DefaultEffort;
  /** New task's model and permission mode before you pick (a project's
   *  permission mode default wins). Settings → Claude. */
  newTaskModel: TaskModel;
  newTaskPermissionMode: PermissionMode;
  customIDE: { path: string; args: string[] };
  customClaudeEnvVars: Record<string, string>;
  usageThresholds: UsageThresholds;
  rotationOrder: string[];
  rotationExclusions: Set<string>;
  unseenTaskIds: Set<string>;
  commitAttribution: string | undefined;
  preferredIDE: string;
  /** Where a file path clicked in a terminal opens: the task's own editor, or
   *  the external one (`openFileLink`, features/editor). */
  openFilesIn: 'dash' | 'ide';
  /** Every HTML file's scripts run in its preview, without asking (features/editor's `htmlScripts`). */
  runHtmlScripts: boolean;
  keybindings: KeyOverrides;
  sidebarCollapsed: boolean;
  taskSidebarCollapsed: boolean;
  /** The task sidebar's tabs shown or hidden everywhere; a project's or a task's own choice wins. */
  taskSidebarTabs: TabChoices;
  /** The Agent tab is called Context and has a Window part. Off by default. */
  contextTab: boolean;
  shellDrawerCollapsed: boolean;
  portsDrawerCollapsed: boolean;
  autoUpdateEnabled: boolean;
  updateNotificationsEnabled: boolean;
  lastSeenReleaseNotesVersion: string | undefined;
  /** Warn when Dash and its sessions use more memory than `memoryWarningGb`,
   *  or the OS reports memory pressure (SystemHealthService). */
  memoryWarning: boolean;
  /** The memory warning's and the health icon's threshold in GB (clampMemoryWarningGb). */
  memoryWarningGb: number;
  /** The health icon beside Settings, coloured by `healthLevel`. */
  systemHealthIcon: boolean;
  /** Put a session to sleep once it has rested, seen, this long (autoSleep.ts). Off by default. */
  autoSleepAfter: AutoSleepAfter;
  /** Whether tasks' Bash commands give way to the person's own apps (main's CommandPriorityService, macOS). */
  commandPriority: CommandPriority;
  /** Added link schemes and what opens without asking; change it through `setLinks`. */
  links: LinkSettings;
}

/** One managed setting: its store field, its storage key and its on-disk codec. */
export interface RegistryEntry<K extends keyof SettingsState = keyof SettingsState> {
  field: K;
  key: string;
  codec: Codec<SettingsState[K]>;
}

/** Legacy shape guard for customIDE. */
function isCustomIDE(v: unknown): boolean {
  const o = v as { path?: unknown; args?: unknown } | null;
  return !!o && typeof o.path === 'string' && Array.isArray(o.args);
}

/** Keybindings codec: the user's overrides, an older stored map converted to them. */
function keybindingsCodec(): Codec<KeyOverrides> {
  return {
    decode: (raw) => decodeKeyOverrides(raw, os),
    encode: (v) => JSON.stringify(v),
  };
}

function entry<K extends keyof SettingsState>(
  field: K,
  key: string,
  codec: Codec<SettingsState[K]>,
): RegistryEntry {
  return { field, key, codec } as unknown as RegistryEntry;
}

export const SETTINGS_REGISTRY: RegistryEntry[] = [
  entry('theme', 'theme', strEnum(THEME_CHOICES, 'system')),
  entry('showTaskTokens', 'showTaskTokens', boolDefaultTrue()),
  entry('showTaskCost', 'showTaskCost', boolDefaultTrue()),
  entry('showRateLimits', 'showRateLimits', boolDefaultTrue()),
  entry('showUsageInline', 'showUsageInline', boolDefaultTrue()),
  entry('limitCircles', 'limitCircles', strEnum(['task', 'every'] as const, 'task')),
  // Renamed from showBurnRate; the stored key stays, so the opt-in
  // carries over.
  entry('showPace', 'showBurnRate', boolDefaultFalse()),
  entry('showConversation', 'showConversation', boolDefaultFalse()),
  // Removed keys (showActiveTasksSection, showContextUsageOnTaskCards,
  // showContextBarOnTaskCards, shellDrawerPosition) are no longer read; their
  // stored values linger, so don't reuse those names.
  entry('sidebarView', 'sidebarView', strEnum(['tasks', 'projects'] as const, 'projects')),
  // Renamed from inactiveSessionsOpen; the stored key stays, so the fold carries over.
  entry('sleepingTasksOpen', 'inactiveSessionsOpen', boolDefaultFalse()),
  entry('contextTab', 'contextTab', boolDefaultFalse()),
  entry('showProjectTokens', 'showProjectTokens', boolDefaultTrue()),
  entry('desktopNotification', 'desktopNotification', boolDefaultFalse()),
  entry('syncShellEnv', 'syncShellEnv', boolDefaultFalse()),
  entry('stopSessionsOnQuit', 'stopSessionsOnQuit', boolDefaultFalse()),
  entry('orchestratorAccess', 'orchestratorAccess', boolDefaultFalse()),
  entry('orchestratorEnabled', 'orchestratorEnabled', boolDefaultTrue()),
  entry(
    'orchestratorPrompt',
    'orchestratorPrompt',
    json<string | null>(null, (v) => v === null || typeof v === 'string'),
  ),
  entry('notificationSound', 'notificationSound', strEnum(NOTIFICATION_SOUNDS, 'off')),
  // A removed palette (e.g. the old 'legacy') falls back to the default.
  entry('terminalTheme', 'terminalTheme', strEnum(TERMINAL_THEME_IDS, 'default')),
  entry('terminalFontFamily', 'terminalFontFamily', str('system')),
  // parseFloat gives NaN for absent, empty or garbage values; clampKeptReady
  // maps NaN to the default.
  entry('terminalsKeptReady', 'terminalsKeptReady', {
    decode: (raw) => clampKeptReady(parseFloat(raw ?? '')),
    encode: (v) => String(v),
  }),
  entry('effortLevel', 'claudeEffortLevel', strEnum(DEFAULT_EFFORTS, 'auto')),
  // The keys New task kept its last pick in; they now hold the default.
  entry('newTaskModel', 'taskModel', strEnum(TASK_MODELS, 'default')),
  entry('newTaskPermissionMode', 'permissionMode', strEnum(PERMISSION_MODES, 'auto')),
  entry(
    'customIDE',
    'customIDE',
    json({ path: '', args: [] as string[] }, isCustomIDE) as Codec<SettingsState['customIDE']>,
  ),
  entry('customClaudeEnvVars', 'customClaudeEnvVars', json<Record<string, string>>({})),
  entry(
    'usageThresholds',
    'usageThresholds',
    json<UsageThresholds>({
      contextPercentage: 80,
      fiveHourPercentage: null,
      sevenDayPercentage: null,
    }),
  ),
  entry('rotationOrder', 'rotationOrder', json<string[]>([])),
  entry('rotationExclusions', 'rotationExclusions', stringSet()),
  entry('unseenTaskIds', 'unseenTaskIds', stringSet()),
  entry('commitAttribution', 'commitAttribution', strOrUndefined()),
  entry('preferredIDE', 'preferredIDE', str('auto')),
  entry('runHtmlScripts', 'runHtmlScripts', boolDefaultFalse()),
  entry('openFilesIn', 'openFilesIn', strEnum(['dash', 'ide'] as const, 'dash')),
  entry('keybindings', 'keybindings', keybindingsCodec()),
  entry('sidebarCollapsed', 'sidebarCollapsed', boolDefaultFalse()),
  // Renamed from changesPanelCollapsed; the stored key stays, so the collapse carries over.
  entry('taskSidebarCollapsed', 'changesPanelCollapsed', boolDefaultFalse()),
  entry('taskSidebarTabs', 'taskSidebarTabs', jsonParsed(parseTabChoices)),
  entry('shellDrawerCollapsed', 'shellDrawerCollapsed', boolDefaultFalse()),
  entry('portsDrawerCollapsed', 'portsDrawerCollapsed', boolDefaultTrue()),
  entry('autoUpdateEnabled', 'autoUpdateEnabled', boolDefaultTrue()),
  entry('updateNotificationsEnabled', 'updateNotificationsEnabled', boolDefaultTrue()),
  entry('lastSeenReleaseNotesVersion', 'lastSeenReleaseNotesVersion', strOrUndefined()),
  entry('memoryWarning', 'memoryWarning', boolDefaultTrue()),
  // NaN maps to the default, as above.
  entry('memoryWarningGb', 'memoryWarningGb', {
    decode: (raw) => clampMemoryWarningGb(parseFloat(raw ?? ''), os === 'darwin'),
    encode: (v) => String(v),
  }),
  entry('systemHealthIcon', 'systemHealthIcon', boolDefaultTrue()),
  entry('autoSleepAfter', 'autoSleepAfter', strEnum(AUTO_SLEEP_CHOICES, 'off')),
  entry(
    'commandPriority',
    'commandPriority',
    strEnum(COMMAND_PRIORITIES, DEFAULT_COMMAND_PRIORITY),
  ),
  // A hand-edited value is cut to what Dash would itself have saved.
  entry('links', 'links', jsonParsed(sanitizeLinkSettings)),
];

/** Initial state = every field decoded from an absent key (its default). */
export function defaultSettings(): SettingsState {
  const out = {} as SettingsState;
  for (const e of SETTINGS_REGISTRY) {
    (out as unknown as Record<string, unknown>)[e.field] = e.codec.decode(null);
  }
  return out;
}
