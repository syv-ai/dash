import type { AskedLeave, Panel } from '@shared/conversation/panel';
import { useResource } from '@renderer/platform';
import { CodeBlock, Markdown } from '@renderer/ui/blocks';
import { AskedArea } from './AskedArea';
import { LINKED, LinkedText } from './LinkedText';
import { PanelHead } from './PanelHead';
import { passagesOf } from './panelBody';
import { Passages } from './PanelText';
import { askedCommand, headOf } from './permission';
import { breakCommands } from './shellBreaks';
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
      {(asked || plan || passagesOf(items).length > 0) && (
        <AskedArea>
          {/* Whole, however long: what is left out here would be allowed unseen. */}
          {asked && (
            <CodeBlock
              code={breakCommands(asked.command)}
              lang="bash"
              copy={asked.command}
              size="prose"
            />
          )}
          {asked?.notes.map((note) => (
            <p key={note} className="type-caption wrap-anywhere">
              {note}
            </p>
          ))}
          {plan && (
            <div className="type-prose">
              <Markdown text={plan} size="prose" parts={LINKED} />
            </div>
          )}
          <Passages taskId={taskId} items={items} />
        </AskedArea>
      )}
    </>
  );
}
