import React from 'react';
import {
  Activity,
  Bell,
  ChartLine,
  CircleUser,
  Code2,
  Download,
  HeartPulse,
  Info,
  Keyboard,
  Link2,
  MessagesSquare,
  Orbit,
  Palette,
  Sparkles,
} from 'lucide-react';
import { useResource } from '@renderer/platform';
import { useUi } from '@renderer/state/ui';
import { Dialog } from '@renderer/ui/blocks';
import { Dot } from '@renderer/ui/components';
import type { TooltipContent } from '@renderer/ui/primitives';
import { dashVersion, useAppUpdate } from '@renderer/features/appUpdate';
import { ConversationTab } from './ConversationTab';
import { UpdatesTab } from '@renderer/features/appUpdate/views';
import { UsageTab } from '@renderer/features/usage/views';
import { type NavDialogItem, NavDialogLayout } from './NavDialogLayout';
import { AboutTab } from './AboutTab';
import { AddAccount } from './AccountDialogs';
import { ACCOUNTS_HINT, AccountsTab } from './AccountsTab';
import { AppearanceTab } from './AppearanceTab';
import { ClaudeTab } from './ClaudeTab';
import { IdeTab } from './IdeTab';
import { KEYBINDINGS_HINT, KeybindingsTab, ResetAllKeybindings } from './KeybindingsTab';
import { LinksTab } from './LinksTab';
import { NotificationsTab } from './NotificationsTab';
import { OrchestratorTab } from './OrchestratorTab';
import { PerformanceTab } from './PerformanceTab';
import { TelemetryTab } from './TelemetryTab';
import { SETTINGS_TABS, type SettingsTab } from './tabs';

const icon = (Icon: React.ComponentType<{ size: number; strokeWidth: number }>) => (
  <Icon size={14} strokeWidth={1.8} />
);

/** Each section's nav icon; its label is `SETTINGS_TABS`'. */
const ICONS: Record<SettingsTab, React.ReactNode> = {
  appearance: icon(Palette),
  notifications: icon(Bell),
  ide: icon(Code2),
  links: icon(Link2),
  accounts: icon(CircleUser),
  'claude-code': icon(Sparkles),
  conversation: icon(MessagesSquare),
  orchestrator: icon(Orbit),
  keybindings: icon(Keyboard),
  usage: icon(Activity),
  performance: icon(HeartPulse),
  updates: icon(Download),
  telemetry: icon(ChartLine),
  about: icon(Info),
};

const NAV_GROUPS: Array<{ label: string; ids: SettingsTab[] }> = [
  { label: 'Interface', ids: ['appearance', 'notifications', 'keybindings'] },
  {
    label: 'Workflow',
    ids: ['accounts', 'claude-code', 'conversation', 'orchestrator', 'ide', 'links', 'usage'],
  },
  { label: 'System', ids: ['performance', 'updates', 'telemetry', 'about'] },
];

/** What a page is for, behind the ⓘ beside its name. */
const HINTS: Partial<Record<SettingsTab, TooltipContent>> = {
  accounts: ACCOUNTS_HINT,
  keybindings: KEYBINDINGS_HINT,
};

/** A page's own actions, beside its name. */
const ACTIONS: Partial<Record<SettingsTab, React.ReactNode>> = {
  accounts: <AddAccount />,
  keybindings: <ResetAllKeybindings />,
};

const isTab = (v: string | undefined): v is SettingsTab => !!v && v in SETTINGS_TABS;

export function SettingsModal({
  onShowWhatsNew,
  onClose,
}: {
  /** Settings › Updates' "What's new": the running version's release notes. */
  onShowWhatsNew: (version: string) => void;
  onClose: () => void;
}) {
  const updateStatus = useAppUpdate((s) => s.status);
  // The store holds the page, so a link opening Settings turns an open one to its page too.
  const page = useUi((s) => s.settingsPage);
  const showTab = useUi((s) => s.setSettingsPage);
  // "tab" or "tab#section": a link can land on one section of a page, until another is picked.
  const [id, landing] = (page ?? '').split('#');
  const tab: SettingsTab = isTab(id) ? id : 'appearance';
  const appVersion = useResource(dashVersion, 'app').data ?? '';

  const updateAvailable = updateStatus?.state === 'available' || !!updateStatus?.installable;
  const groups = NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.ids.map(
      (id): NavDialogItem<SettingsTab> => ({
        id,
        label: SETTINGS_TABS[id],
        icon: ICONS[id],
        badge:
          id === 'updates' && updateAvailable ? <Dot tone="neutral" label="Update ready" /> : null,
      }),
    ),
  }));

  return (
    <Dialog size="nav" onClose={onClose}>
      <NavDialogLayout
        title="Settings"
        groups={groups}
        value={tab}
        onChange={showTab}
        heading={SETTINGS_TABS[tab]}
        hint={HINTS[tab]}
        actions={ACTIONS[tab]}
        navFooter={appVersion ? `Dash ${appVersion}` : null}
      >
        {tab === 'appearance' && <AppearanceTab />}
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'ide' && <IdeTab />}
        {tab === 'links' && <LinksTab />}
        {tab === 'accounts' && <AccountsTab />}
        {tab === 'claude-code' && <ClaudeTab />}
        {tab === 'conversation' && <ConversationTab />}
        {tab === 'orchestrator' && <OrchestratorTab />}
        {tab === 'keybindings' && <KeybindingsTab />}
        {tab === 'usage' && <UsageTab />}
        {tab === 'performance' && <PerformanceTab landing={landing} />}
        {tab === 'updates' && <UpdatesTab onShowWhatsNew={onShowWhatsNew} />}
        {tab === 'telemetry' && <TelemetryTab />}
        {tab === 'about' && <AboutTab />}
      </NavDialogLayout>
    </Dialog>
  );
}
