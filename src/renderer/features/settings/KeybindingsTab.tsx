import React, { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_KEYBINDINGS, groupByCategory, useSettings } from '@renderer/state/settings';
import { Badge, Button, Kbd } from '@renderer/ui/primitives';
import { FormSection, SettingRow } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { useDomEvent } from '@renderer/ui/hooks';
import { type KeyBinding, bindingFromEvent, getBindingKeys } from '@renderer/lib';

function isModified(binding: KeyBinding): boolean {
  const def = DEFAULT_KEYBINDINGS[binding.id];
  if (!def) return false;
  return (
    binding.mod !== def.mod ||
    binding.shift !== def.shift ||
    binding.alt !== def.alt ||
    binding.key !== def.key
  );
}

/** Ctrl+Tab rotation: fixed, listed so it can be found. */
const FIXED = [
  { label: 'Next active task', keys: ['Ctrl', '⇥'] },
  { label: 'Previous active task', keys: ['Ctrl', '⇧', '⇥'] },
];

export const KEYBINDINGS_HINT = 'Click a shortcut, then press the new keys. Esc cancels.';

/** Puts every shortcut back; in the section's header. */
export function ResetAllKeybindings() {
  const keybindings = useSettings((s) => s.keybindings);
  const setKeybindings = useSettings((s) => s.setKeybindings);
  const modified = Object.values(keybindings).some(isModified);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={!modified}
      onClick={() => setKeybindings({ ...DEFAULT_KEYBINDINGS })}
    >
      <RotateCcw size={14} strokeWidth={1.8} />
      Reset all
    </Button>
  );
}

export function KeybindingsTab() {
  const keybindings = useSettings((s) => s.keybindings);
  const setKeybindings = useSettings((s) => s.setKeybindings);

  const change = (id: string, updated: KeyBinding) =>
    setKeybindings({ ...keybindings, [id]: updated });
  const reset = (id: string) => {
    const def = DEFAULT_KEYBINDINGS[id];
    if (def) setKeybindings({ ...keybindings, [id]: { ...def } });
  };

  return (
    <>
      {groupByCategory(keybindings).map((group) => (
        <FormSection key={group.category} title={group.category}>
          {group.items.map((binding) => {
            const modified = isModified(binding);
            return (
              <SettingRow
                key={binding.id}
                label={
                  <span className="flex items-center gap-2">
                    {binding.label}
                    {modified && <Badge size="sm">Changed</Badge>}
                  </span>
                }
                control={
                  <span className="flex items-center gap-1">
                    <KeyRecorder binding={binding} onChange={(b) => change(binding.id, b)} />
                    <IconButton
                      size="sm"
                      title={modified ? 'Reset to default' : 'Default'}
                      disabled={!modified}
                      onClick={() => reset(binding.id)}
                    >
                      <RotateCcw size={14} strokeWidth={1.8} />
                    </IconButton>
                  </span>
                }
              />
            );
          })}
        </FormSection>
      ))}

      <FormSection title="Active tasks" hint="Fixed; not rebindable.">
        {FIXED.map(({ label, keys }) => (
          <SettingRow key={label} label={label} control={<Keys keys={keys} />} />
        ))}
      </FormSection>
    </>
  );
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-0.5">
      {keys.map((k, i) => (
        <Kbd key={i}>{k}</Kbd>
      ))}
    </span>
  );
}

/** The shortcut as keys; click to record a new one. */
function KeyRecorder({
  binding,
  onChange,
}: {
  binding: KeyBinding;
  onChange: (b: KeyBinding) => void;
}) {
  const [recording, setRecording] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  // Recording over: the button lets go of the focus it took on the click.
  const stop = () => {
    setRecording(false);
    ref.current?.blur();
  };

  // While recording, every key is the recorder's: it listens on window in the
  // capture phase, the first stop of any keydown, and stops it there, so Esc
  // cancels the recording and never reaches the Settings dialog's Esc
  // (Radix listens on document) nor the keymap.
  useDomEvent(
    recording ? window : null,
    'keydown',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        stop();
        return;
      }
      const result = bindingFromEvent(e);
      if (!result) return;
      onChange({ ...binding, ...result });
      stop();
    },
    { capture: true },
  );

  return (
    <Button
      ref={ref}
      variant={recording ? 'secondary' : 'ghost'}
      size="sm"
      aria-label={`${binding.label}: change shortcut`}
      onClick={() => setRecording(true)}
    >
      {recording ? (
        <span className="motion-safe:animate-pulse">Press keys…</span>
      ) : (
        <Keys keys={getBindingKeys(binding)} />
      )}
    </Button>
  );
}
