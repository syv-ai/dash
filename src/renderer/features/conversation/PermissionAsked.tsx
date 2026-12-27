import { useResource } from '@renderer/platform';
import { cutText } from '@shared/conversation/transcript';
import { Markdown } from '@renderer/ui/blocks';
import { Command } from './CallText';
import { LINKED, LinkedText } from './LinkedText';
import { PanelText } from './PanelText';
import { askedCommand, type Permission } from './permission';
import { conversation } from './store';

/** What there is to judge a permission by: what it is for, and the command, the change or the plan itself. */
export function PermissionAsked({
  taskId,
  permission: { about, command, plan, items },
}: {
  taskId: string;
  permission: Permission;
}) {
  return (
    <>
      {about && (
        <p className="type-caption -mt-2 shrink-0 wrap-anywhere select-text">
          <LinkedText text={about} />
        </p>
      )}
      {command && <AskedCommand taskId={taskId} lines={command} />}
      {plan && (
        <div className="type-prose scrollbar-thin-hover conversation-asked select-text">
          <Markdown text={plan} size="prose" parts={LINKED} />
        </div>
      )}
      <PanelText taskId={taskId} items={items} />
    </>
  );
}

function AskedCommand({ taskId, lines }: { taskId: string; lines: string[] }) {
  const { command, notes } = askedCommand(lines, useResource(conversation, taskId).data);
  return (
    <div className="scrollbar-thin-hover conversation-asked flex flex-col gap-2 select-text">
      <Command text={cutText(command)} tool="Bash" />
      {notes.map((note) => (
        <p key={note} className="type-caption wrap-anywhere">
          {note}
        </p>
      ))}
    </div>
  );
}
