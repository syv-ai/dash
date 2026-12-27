import type { AskedLeave } from '@shared/conversation/panel';
import { useResource } from '@renderer/platform';
import { cutText } from '@shared/conversation/transcript';
import { Markdown } from '@renderer/ui/blocks';
import { Command } from './CallText';
import { LINKED, LinkedText } from './LinkedText';
import { PanelText } from './PanelText';
import { askedCommand } from './permission';
import { conversation } from './store';

/** What there is to judge a permission by: what it is for, and the command, the change or the plan itself. */
export function PermissionAsked({
  taskId,
  leave: { about, command, plan, items },
}: {
  taskId: string;
  leave: AskedLeave;
}) {
  return (
    <>
      {command ? (
        <AskedCommand taskId={taskId} reason={about} lines={command} />
      ) : (
        about && <About text={about} />
      )}
      {plan && (
        <div className="type-prose scrollbar-thin-hover conversation-asked select-text">
          <Markdown text={plan} size="prose" parts={LINKED} />
        </div>
      )}
      <PanelText taskId={taskId} items={items} />
    </>
  );
}

function About({ text }: { text: string }) {
  return (
    <p className="type-caption -mt-2 shrink-0 wrap-anywhere select-text">
      <LinkedText text={text} />
    </p>
  );
}

function AskedCommand({
  taskId,
  reason: said,
  lines,
}: {
  taskId: string;
  reason: string | null;
  lines: string[];
}) {
  const { data: page } = useResource(conversation, taskId);
  const { reason, command, notes } = askedCommand(said, lines, page);
  return (
    <>
      {reason && <About text={reason} />}
      <div className="scrollbar-thin-hover conversation-asked flex flex-col gap-2 select-text">
        <Command text={cutText(command)} tool="Bash" />
        {notes.map((note) => (
          <p key={note} className="type-caption wrap-anywhere">
            {note}
          </p>
        ))}
      </div>
    </>
  );
}
