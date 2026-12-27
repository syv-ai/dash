import type { Ref } from 'react';
import type { ShownScript } from '@shared/conversation/panel';
import { cutText } from '@shared/conversation/transcript';
import { CodeBlock } from '@renderer/ui/blocks';
import { Command } from './CallText';

/** A script in the background: how it stands, what it runs and what it wrote last. */
export function ScriptShown({
  script: { facts, command, output, extent },
  ref,
}: {
  script: ShownScript;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <>
      <p className="type-caption -mt-2 shrink-0">{facts.join(' · ')}</p>
      <div
        ref={ref}
        className="scrollbar-thin-hover conversation-asked flex flex-col gap-2 select-text"
      >
        <Command text={cutText(command)} tool="Bash" />
        {output === null ? (
          <p className="type-caption">No output yet</p>
        ) : (
          <CodeBlock code={output} copy={output} size="prose" capped />
        )}
        {extent && <p className="type-caption">{extent}</p>}
      </div>
    </>
  );
}
