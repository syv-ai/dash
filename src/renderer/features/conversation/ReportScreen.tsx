import { useState } from 'react';
import type { Panel } from '@shared/conversation/panel';
import { openLink, track, useResource } from '@renderer/platform';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@renderer/ui/blocks';
import { Button, Textarea, useModalClose } from '@renderer/ui/primitives';
import { dashVersion } from '@renderer/features/appUpdate';
import { dockIn, useDocks } from './dockStore';
import { issueUrl, screenReport } from './screenReport';

/** Offers to tell the Dash team of a panel Dash can't read, the only way its text gets to them. */
export function ReportScreen({ taskId, panel }: { taskId: string; panel: Panel }) {
  // As it was when asked for: the screen may go on under the dialog.
  const [lines, setLines] = useState<readonly string[] | null>(null);
  return (
    <>
      <Button variant="ghost" size="sm" className="mr-auto" onClick={() => setLines(panel.raw)}>
        Report this screen
      </Button>
      {lines && (
        <Dialog onClose={() => setLines(null)}>
          <Report taskId={taskId} lines={lines} />
        </Dialog>
      )}
    </>
  );
}

function Report({ taskId, lines }: { taskId: string; lines: readonly string[] }) {
  const close = useModalClose();
  const claude = useDocks((s) => dockIn(s, taskId).version);
  const dash = useResource(dashVersion, 'app').data ?? '';
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? screenReport(lines, claude, dash);
  const open = () => {
    track('conversation_screen_reported');
    void openLink(issueUrl(text));
    close();
  };
  return (
    <>
      <DialogHeader
        title="Report this screen"
        description="Dash doesn't recognise it yet. With its text, the Dash team can teach it to."
      />
      <DialogBody>
        <div className="flex flex-col gap-3">
          <p className="type-body">
            Issues are public, so take out what others shouldn&apos;t read. Nothing leaves your
            computer before you open the issue, and it is posted when you submit it on GitHub.
          </p>
          <Textarea
            aria-label="Text of the report"
            autoGrow={{ minRows: 6, maxRows: 16 }}
            value={text}
            onChange={(e) => setEdited(e.target.value)}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button onClick={open} disabled={!text.trim()}>
          Open issue on GitHub
        </Button>
      </DialogFooter>
    </>
  );
}
