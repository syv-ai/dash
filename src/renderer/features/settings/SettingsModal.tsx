import React from 'react';
import {
  Activity,
  Bell,
  ChartLine,
  Code2,
  Download,
  HeartPulse,
  Info,
  Keyboard,
  Link2,
  Palette,
  Sparkles,
} from 'lucide-react';
import { useResource } from '@renderer/platform';
import { useUi } from '@renderer/state/ui';
import { useRuntime } from '@renderer/state/runtime';
import { Dialog } from '@renderer/ui/blocks';
import { Dot } from '@renderer/ui/components';
import { dashVersion } from '@renderer/features/appUpdate';
import { UpdatesTab } from '@renderer/features/appUpdate/views';
import { UsageTab } from '@renderer/features/usage/views';
import { type NavDialogItem, NavDialogLayout } from './NavDialogLayout';
import { AboutTab } from './AboutTab';
import { AppearanceTab } from './AppearanceTab';
import { ClaudeTab } from './ClaudeTab';
import { IdeTab } from './IdeTab';
import { KEYBINDINGS_HINT, KeybindingsTab, ResetAllKeybindings } from './KeybindingsTab';
import { LinksTab } from './LinksTab';
import { NotificationsTab } from './NotificationsTab';
import { PerformanceTab } from './PerformanceTab';
import { TelemetryTab } from './TelemetryTab';

type SettingsTab =
  | 'appearance'
  | 'notifications'
  | 'ide'
  | 'links'
  | 'claude-code'
  | 'keybindings'
  | 'usage'
  | 'performance'
  | 'updates'
  | 'telemetry'
  | 'about';

const icon = (Icon: React.ComponentType<{ size: number; strokeWidth: number }>) => (
  <Icon size={14} strokeWidth={1.8} />
);

/** Each section's nav label and icon. */
const SECTIONS: Record<SettingsTab, { label: string; icon: React.ReactNode }> = {
  appearance: { label: 'Appearance', icon: icon(Palette) },
  notifications: { label: 'Notifications', icon: icon(Bell) },
  ide: { label: 'Editor', icon: icon(Code2) },
  links: { label: 'Links', icon: icon(Link2) },
  'claude-code': { label: 'Claude', icon: icon(Sparkles) },
  keybindings: { label: 'Keybindings', icon: icon(Keyboard) },
  usage: { label: 'Usage', icon: icon(Activity) },
  performance: { label: 'Performance', icon: icon(HeartPulse) },
  updates: { label: 'Updates', icon: icon(Download) },
  telemetry: { label: 'Telemetry', icon: icon(ChartLine) },
  about: { label: 'About', icon: icon(Info) },
};

const NAV_GROUPS: Array<{ label: string; ids: SettingsTab[] }> = [
  { label: 'Interface', ids: ['appearance', 'notifications', 'keybindings'] },
  { label: 'Workflow', ids: ['claude-code', 'ide', 'links', 'usage'] },
  { label: 'System', ids: ['performance', 'updates', 'telemetry', 'about'] },
];

const isTab = (v: string | undefined): v is SettingsTab => !!v && v in SECTIONS;

export function SettingsModal({
  onShowWhatsNew,
  onClose,
}: {
  /** Settings › Updates' "What's new": the running version's release notes. */
  onShowWhatsNew: (version: string) => void;
  onClose: () => void;
}) {
  const updateStatus = useRuntime((s) => s.updateStatus);
  // The store holds the page, so a link opening Settings turns an open one to its page too.
  const page = useUi((s) => s.settingsPage);
  const showTab = useUi((s) => s.setSettingsPage);
  // "tab" or "tab#section": a link can land on one section of a page, until another is picked.
  const [id, landing] = (page ?? '').split('#');
  const tab: SettingsTab = isTab(id) ? id : 'appearance';
  const appVersion = useResource(dashVersion, 'app').data ?? '';

  const updateAvailable = updateStatus?.state === 'available' || updateStatus?.state === 'ready';
  const groups = NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.ids.map(
      (id): NavDialogItem<SettingsTab> => ({
        id,
        label: SECTIONS[id].label,
        icon: SECTIONS[id].icon,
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
        heading={SECTIONS[tab].label}
        hint={tab === 'keybindings' ? KEYBINDINGS_HINT : undefined}
        actions={tab === 'keybindings' ? <ResetAllKeybindings /> : undefined}
        navFooter={appVersion ? `Dash ${appVersion}` : null}
      >
        {tab === 'appearance' && <AppearanceTab />}
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'ide' && <IdeTab />}
        {tab === 'links' && <LinksTab />}
        {tab === 'claude-code' && <ClaudeTab />}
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
