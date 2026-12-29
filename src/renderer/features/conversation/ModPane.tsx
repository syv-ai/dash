import { CLOSE_PANE, paneButtons, type PaneButton } from '@shared/conversation/pane';
import { Button } from '@renderer/ui/primitives';
import { AskedArea } from './AskedArea';
import { pressInPane } from './dockStore';
import { PanelFooter } from './PanelFooter';
import { ScreenLines } from './ScreenLines';

/** The pane a mod has open, word for word over the message box, its buttons as Dash's own. */
export function ModPane({ taskId, lines }: { taskId: string; lines: readonly string[] }) {
  const press = (button: PaneButton) => void pressInPane(taskId, button);
  const isClose = ({ label }: PaneButton) => label === CLOSE_PANE;
  const buttons = paneButtons(lines);
  return (
    <section
      aria-label="A mod's pane"
      className="scrollbar-thin-hover mb-2 flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-raised px-4 py-3"
    >
      <p className="type-caption">A mod in this session shows this.</p>
      <AskedArea label="What the mod shows">
        <ScreenLines lines={lines.filter((line) => line !== CLOSE_PANE)} />
      </AskedArea>
      <PanelFooter>
        <div className="mr-auto flex min-w-0 flex-wrap gap-1.5">
          {buttons
            .filter((button) => !isClose(button))
            .map((button) => (
              <Button
                key={`${button.nth} ${button.label}`}
                variant="secondary"
                size="sm"
                onClick={() => press(button)}
              >
                {button.label}
              </Button>
            ))}
        </div>
        {buttons.filter(isClose).map((button) => (
          <Button key="close" variant="ghost" size="sm" onClick={() => press(button)}>
            Close
          </Button>
        ))}
      </PanelFooter>
    </section>
  );
}
