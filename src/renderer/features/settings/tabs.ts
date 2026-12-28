/** Settings' pages by id, each with its nav label: the dialog's nav and the palette's commands. */
export const SETTINGS_TABS = {
  appearance: 'Appearance',
  notifications: 'Notifications',
  ide: 'Editor',
  links: 'Links',
  accounts: 'Accounts',
  'claude-code': 'Claude',
  conversation: 'Conversation',
  orchestrator: 'Orchestrator',
  keybindings: 'Keybindings',
  usage: 'Usage',
  performance: 'Performance',
  updates: 'Updates',
  telemetry: 'Telemetry',
  about: 'About',
} as const;

export type SettingsTab = keyof typeof SETTINGS_TABS;
