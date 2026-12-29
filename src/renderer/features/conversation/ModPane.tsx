import { useState } from 'react';
import { besideButtons, paneButtons } from '@shared/conversation/pane';
import { Button } from '@renderer/ui/primitives';
import { AskedArea } from './AskedArea';
import { pressInPane } from './dockStore';
import { PanelFooter } from './PanelFooter';
import { ScreenLines } from './ScreenLines';

/** The pane a mod has open, word for word over the message box, its buttons as Dash's own. */
export function ModPane({ taskId, lines }: { taskId: string; lines: readonly string[] }) {
  const [isPressing, setIsPressing] = useState(false);
  const press = (at: number) => {
    if (isPressing) return;
    setIsPressing(true);
    void pressInPane(taskId, lines, at).then(() => setIsPressing(false));
  };
  const buttons = paneButtons(lines).map((button, at) => ({ ...button, at }));
  const isAlone = (label: string) => buttons.filter((b) => b.label === label).length === 1;
  // Only marked as off: one that is disabled loses the keyboard.
  const off = { 'aria-disabled': isPressing || undefined };
  return (
    <section
      aria-label="A mod's pane"
      className="scrollbar-thin-hover mb-2 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      <p className="type-caption">A mod in this session shows this.</p>
      <AskedArea label="What the mod shows">
        <ScreenLines lines={lines.slice(0, -1)} />
      </AskedArea>
      <PanelFooter>
        <div className="mr-auto flex min-w-0 flex-wrap gap-1.5">
          {buttons.slice(0, -1).map(({ label, line, at }) => {
            const beside = isAlone(label) ? '' : besideButtons(lines[line]!);
            return (
              <Button key={at} {...off} variant="secondary" size="sm" onClick={() => press(at)}>
                {label}
                {beside && <span className="type-caption max-w-48 truncate">{beside}</span>}
              </Button>
            );
          })}
        </div>
        {buttons.slice(-1).map(({ label, at }) => (
          <Button key={label} {...off} variant="ghost" size="sm" onClick={() => press(at)}>
            Close
          </Button>
        ))}
      </PanelFooter>
    </section>
  );
}
