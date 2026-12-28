import type { KeyboardEvent } from 'react';
import { chord } from '@shared/keyChord';
import { SIDE_QUESTION_COMMAND } from '@shared/conversation/commandNames';
import { chordKeys } from '@renderer/lib';
import { useUi } from '@renderer/state/ui';
import { Button, Keys } from '@renderer/ui/primitives';
import { TAKES_KEYS } from './dockFocus';
import { showHelp } from './ownPages';
import { PanelFooter } from './PanelFooter';

const keysOf = (spec: string) => chordKeys(chord(spec));

/** What the message box takes, the most used first. */
const SHORTCUTS: readonly { keys: readonly string[]; does: string }[] = [
  { keys: keysOf('Enter'), does: 'Send' },
  { keys: keysOf('Shift+Enter'), does: 'Start a new line' },
  { keys: ['/'], does: 'Commands and skills' },
  { keys: ['@'], does: 'Files, folders and agents' },
  { keys: ['!'], does: 'Run a shell command' },
  { keys: [SIDE_QUESTION_COMMAND], does: 'Ask Claude on the side' },
  { keys: keysOf('ArrowUp'), does: 'Your earlier messages' },
  { keys: keysOf('Shift+Tab'), does: 'Next permission mode' },
  { keys: keysOf('Escape'), does: 'Stop Claude' },
];

/** The message box's shortcuts, in its place until closed (`/help`). */
export function Help({ taskId }: { taskId: string }) {
  const close = () => showHelp(taskId, false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  };
  return (
    <section
      aria-label="Shortcuts"
      onKeyDown={onKeyDown}
      className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 py-3"
    >
      <h3 className="type-heading">Shortcuts in the message box</h3>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
        {SHORTCUTS.map(({ keys, does }) => (
          <div key={does} className="flex items-center justify-between gap-3">
            <dt className="type-body">{does}</dt>
            <dd>
              <Keys keys={keys} />
            </dd>
          </div>
        ))}
      </dl>
      <PanelFooter>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => useUi.getState().openSettings('keybindings')}
        >
          All of Dash&apos;s shortcuts
        </Button>
        <Button {...TAKES_KEYS} variant="secondary" size="sm" onClick={close}>
          Close
        </Button>
      </PanelFooter>
    </section>
  );
}
