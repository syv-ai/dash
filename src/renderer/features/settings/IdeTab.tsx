import { useId } from 'react';
import { FolderOpen } from 'lucide-react';
import { useAvailableIdes } from '@renderer/features/ide';
import { useSettings } from '@renderer/state/settings';
import { Code, Input, Select, Textarea } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { IconButton, Segmented } from '@renderer/ui/components';
import { browseCustomIde } from './actions';

export function IdeTab() {
  const availableIDEs = useAvailableIdes();
  const preferredIDE = useSettings((s) => s.preferredIDE);
  const setPreferredIDE = useSettings((s) => s.setPreferredIDE);
  const customIDE = useSettings((s) => s.customIDE);
  const setCustomIDE = useSettings((s) => s.setCustomIDE);
  const openFilesIn = useSettings((s) => s.openFilesIn);
  const setOpenFilesIn = useSettings((s) => s.setOpenFilesIn);
  const runHtmlScripts = useSettings((s) => s.runHtmlScripts);
  const setRunHtmlScripts = useSettings((s) => s.setRunHtmlScripts);
  const pathId = useId();
  const argsId = useId();

  const ideOptions = [
    ...(availableIDEs.length > 0
      ? [
          { value: 'auto', label: 'Auto' },
          ...availableIDEs.map((i) => ({ value: i.id, label: i.label })),
        ]
      : []),
    { value: 'custom', label: 'Custom' },
  ];

  return (
    <>
      <FormSection title="Files">
        <SettingRow
          label="Open files in"
          hint={
            openFilesIn === 'dash'
              ? "A file path you click in a terminal opens in the task's editor, at its line. One outside the task's folder goes to the external editor."
              : 'A file path you click in a terminal opens in $VISUAL or $EDITOR, else the first of Cursor, VS Code or Zed found, else the system default.'
          }
          control={
            <Segmented
              aria-label="Open files in"
              fullWidth={false}
              size="sm"
              value={openFilesIn}
              options={[
                { value: 'dash', label: 'Dash editor' },
                { value: 'ide', label: 'External editor' },
              ]}
              onChange={setOpenFilesIn}
            />
          }
        />
        <SwitchField
          label="Run scripts in HTML files"
          hint="An HTML file's preview runs its scripts without asking. The page can't reach Dash or your files, it can't connect to the network, and its links don't open."
          checked={runHtmlScripts}
          onCheckedChange={setRunHtmlScripts}
        />
      </FormSection>
      <FormSection title="IDE">
        <SettingRow
          label="Preferred IDE"
          hint="Open in IDE on a task, a project, or a file or folder in the tree. Only installed IDEs are listed."
          note={
            availableIDEs.length === 0
              ? 'No supported IDE found (Cursor, VS Code, Windsurf, Antigravity, Zed).'
              : undefined
          }
          control={
            <Select
              aria-label="IDE"
              className="w-56"
              value={preferredIDE}
              onValueChange={setPreferredIDE}
              options={ideOptions}
            />
          }
        />
        {preferredIDE === 'custom' && (
          <>
            <SettingRow
              label="Executable"
              htmlFor={pathId}
              control={
                <span className="flex w-72 items-center gap-1">
                  <Input
                    id={pathId}
                    value={customIDE.path}
                    onChange={(e) => setCustomIDE({ ...customIDE, path: e.target.value })}
                    placeholder="/Applications/MyIDE.app/…/myide"
                  />
                  <IconButton title="Browse" onClick={() => void browseCustomIde()}>
                    <FolderOpen size={14} strokeWidth={1.8} />
                  </IconButton>
                </span>
              }
            />
            <SettingRow
              label="Arguments"
              htmlFor={argsId}
              hint={
                <>
                  One per line. <Code>{'{path}'}</Code> places the folder; without it the folder
                  goes last.
                </>
              }
              control={
                <Textarea
                  id={argsId}
                  value={customIDE.args.join('\n')}
                  onChange={(e) =>
                    setCustomIDE({
                      ...customIDE,
                      args: e.target.value.split('\n').filter((line) => line.length > 0),
                    })
                  }
                  rows={2}
                  placeholder={'--new-window\n{path}'}
                  variant="code"
                  className="w-72 resize-none"
                />
              }
            />
          </>
        )}
      </FormSection>
    </>
  );
}
