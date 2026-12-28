import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { CONVERSATION_CLAUDE_VERSION } from '@shared/showsConversation';
import { compareVersions } from '@shared/versions';
import { useResource } from '@renderer/platform';
import { claudeCli } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { Code, Kbd, Notice } from '@renderer/ui/primitives';
import { FormSection, SwitchField } from '@renderer/ui/blocks';

const MIN_CLAUDE = CONVERSATION_CLAUDE_VERSION.join('.');

/** Settings › Conversation: whether sessions show in Dash's own interface, and what that means. */
export function ConversationTab() {
  const isOn = useSettings((s) => s.showConversation);
  const setOn = useSettings((s) => s.setShowConversation);
  const version = useResource(claudeCli, 'cli').data?.version?.split(' ')[0];
  const isTooOld = !!version && compareVersions(version, MIN_CLAUDE) < 0;

  return (
    <>
      <FormSection>
        <SwitchField
          label="Show sessions as conversations"
          helperText="An early look. You can go back at any time, and lose nothing."
          checked={isOn}
          onCheckedChange={setOn}
        />
        {isTooOld && (
          <Notice icon={<AlertCircle size={14} strokeWidth={1.8} />}>
            This needs Claude Code {MIN_CLAUDE} or later, and you have {version}. Run{' '}
            <Code>claude update</Code>
          </Notice>
        )}
      </FormSection>

      <Explained title="What it does">
        <p>
          A task shows its session as a conversation in Dash&rsquo;s own interface, in place of
          Claude Code&rsquo;s terminal: messages, tool calls, plans and questions, with a message
          box under them.
        </p>
        <p>
          It is the same Claude Code underneath, with the same account, permissions, commands and
          skills. Dash only draws it another way.
        </p>
      </Explained>

      <Explained title="When it changes over">
        <p>
          A session that runs changes over once Claude&rsquo;s turn ends, in both directions, and
          goes on in the same conversation. The orchestrator always keeps its terminal.
        </p>
        <p>
          One task can go its own way: &ldquo;Show as terminal&rdquo; or &ldquo;Show as
          conversation&rdquo; in its menu.
        </p>
      </Explained>

      <Explained title="What works differently">
        <ul className="flex list-disc flex-col gap-1.5 pl-4">
          <li>
            <Code>/usage</Code>, <Code>/cost</Code> and <Code>/stats</Code> open Dash&rsquo;s Usage
            page.
          </li>
          <li>
            <Code>/help</Code> lists the message box&rsquo;s shortcuts. <Kbd>/</Kbd> lists commands
            and <Kbd>@</Kbd> files, as in the terminal.
          </li>
          <li>
            A screen of Claude Code&rsquo;s that Dash doesn&rsquo;t know, such as one from a newer
            version, shows as plain text, and takes the same keys.
          </li>
        </ul>
      </Explained>
    </>
  );
}

function Explained({ title, children }: { title: string; children: ReactNode }) {
  return (
    <FormSection title={title}>
      <div className="type-body flex flex-col gap-2">{children}</div>
    </FormSection>
  );
}
