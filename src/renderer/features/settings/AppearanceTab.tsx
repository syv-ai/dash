import { Monitor, Moon, Sun } from 'lucide-react';
import { withTabChoice } from '@shared/sidebarTabs';
import {
  TERMINAL_THEMES,
  resolveTheme,
  TERMINAL_FONTS,
  resolveTerminalFontValue,
} from '@renderer/features/terminal';
import { trackHiddenTabs } from '@renderer/features/tasks';
import { SidebarTabRows } from '@renderer/features/tasks/views';
import { useSettings } from '@renderer/state/settings';
import { Select } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { Segmented } from '@renderer/ui/components';
import { useIsDark } from './useIsDark';
import { SwatchStrip } from './SwatchStrip';

export function AppearanceTab() {
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const terminalTheme = useSettings((s) => s.terminalTheme);
  const setTerminalTheme = useSettings((s) => s.setTerminalTheme);
  const terminalFontFamily = useSettings((s) => s.terminalFontFamily);
  const setTerminalFontFamily = useSettings((s) => s.setTerminalFontFamily);
  const sidebarTabs = useSettings((s) => s.taskSidebarTabs);
  const setSidebarTabs = useSettings((s) => s.setTaskSidebarTabs);
  const contextTab = useSettings((s) => s.contextTab);
  const setContextTab = useSettings((s) => s.setContextTab);
  return (
    <>
      <FormSection>
        <SettingRow
          label="Theme"
          hint="System follows your OS's light or dark appearance as it changes."
          control={
            <Segmented
              aria-label="Theme"
              fullWidth={false}
              size="sm"
              value={theme}
              options={[
                { value: 'system', label: 'System', icon: <Monitor size={14} strokeWidth={1.8} /> },
                { value: 'light', label: 'Light', icon: <Sun size={14} strokeWidth={1.8} /> },
                { value: 'dark', label: 'Dark', icon: <Moon size={14} strokeWidth={1.8} /> },
              ]}
              onChange={setTheme}
            />
          }
        />
      </FormSection>

      <FormSection
        title="Task sidebar tabs"
        hint="Which tabs a task's sidebar shows, Files always among them, where the task has something for them. A project (in its settings) or a task (in its Details) can choose otherwise."
      >
        <SidebarTabRows
          value={sidebarTabs}
          onPick={(tab, choice) => {
            const next = withTabChoice(sidebarTabs, tab, choice);
            setSidebarTabs(next);
            trackHiddenTabs('app', sidebarTabs, next);
          }}
        />
        <SwitchField
          label="Agent as Context"
          hint="Calls the Agent tab Context and adds a Window part beside Scratchpad and Memory: how full the session's context window is, and the last request's tokens."
          checked={contextTab}
          onCheckedChange={setContextTab}
        />
      </FormSection>

      <FormSection title="Terminal">
        <SettingRow
          label="Palette"
          hint="The task terminal's colours. Default follows the theme."
          control={
            <Select
              aria-label="Terminal palette"
              className="w-56"
              value={terminalTheme}
              onValueChange={setTerminalTheme}
              options={TERMINAL_THEMES.map((t) => ({ value: t.id, label: t.name }))}
              renderOption={(opt) => <PaletteOption id={opt.value} label={opt.label} />}
            />
          }
        />
        <SettingRow
          label="Font"
          hint="The task terminal and the shell drawer."
          control={
            <Select
              aria-label="Terminal font"
              className="w-56"
              value={terminalFontFamily}
              onValueChange={setTerminalFontFamily}
              options={TERMINAL_FONTS.map((f) => ({
                value: f.id,
                label: f.label,
                fontFamily: resolveTerminalFontValue(f.id),
              }))}
            />
          }
        />
      </FormSection>
    </>
  );
}

/** A terminal palette in the picker: its preview strip, then its name. */
function PaletteOption({ id, label }: { id: string; label: string }) {
  const dark = useIsDark();
  const t = TERMINAL_THEMES.find((x) => x.id === id);
  if (!t) return <>{label}</>;
  // 'default' follows the app's light/dark; the rest are fixed.
  const background = resolveTheme(t.id, dark).background || '#000';
  return (
    <span className="flex items-center gap-2">
      <SwatchStrip
        size="sm"
        background={background}
        colors={[t.theme.red, t.theme.green, t.theme.blue, t.theme.yellow, t.theme.magenta].map(
          (c) => c || '#888',
        )}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}
