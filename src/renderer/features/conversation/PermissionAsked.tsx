import type { AskedLeave, Panel } from '@shared/conversation/panel';
import { useResource } from '@renderer/platform';
import { cutText } from '@shared/conversation/transcript';
import { Markdown } from '@renderer/ui/blocks';
import { Command } from './CallText';
import { LINKED, LinkedText } from './LinkedText';
import { PanelHead } from './PanelHead';
import { PanelText } from './PanelText';
import { askedCommand, headOf } from './permission';
import { conversation } from './store';

/** What there is to judge a permission by: what is asked and why, and the command, the change or the plan itself. */
export function PermissionAsked({
  taskId,
  panel,
  leave,
}: {
  taskId: string;
  panel: Panel;
  leave: AskedLeave;
}) {
  const { data: page } = useResource(conversation, taskId);
  const { about, plan, items } = leave;
  const asked = leave.command && askedCommand(about, leave.command, page);
  const reason = asked ? asked.reason : about;
  const { icon, question } = headOf(leave);
  return (
    <>
      <PanelHead
        panel={panel}
        isAsking
        icon={icon}
        title={question}
        description={reason && <LinkedText text={reason} />}
      />
      {asked && (
        <div className="scrollbar-thin-hover conversation-asked flex flex-col gap-2 select-text">
          <Command text={cutText(asked.command)} tool="Bash" />
          {asked.notes.map((note) => (
            <p key={note} className="type-caption wrap-anywhere">
              {note}
            </p>
          ))}
        </div>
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
