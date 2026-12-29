// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  toRows,
  type ConversationEntry,
  type ConversationRow,
} from '@shared/conversation/transcript';
import { MessageScroller } from '@renderer/ui/primitives';

/* Which rows are drawn again as the session writes on. */

const drawn: string[] = [];
vi.mock('../ConversationRowView', () => ({
  ConversationRowView: ({ row }: { row: ConversationRow }) => {
    drawn.push(row.id);
    return null;
  },
}));

const { ConversationRows } = await import('../ConversationRows');

const entry = (id: string, block: ConversationEntry['blocks'][number]): ConversationEntry => ({
  ...{ id, parent: null, message: 'm', at: null, copiedFrom: null, blocks: [block] },
});
const whole = (text: string) => ({ text, cut: 0 });
const says = (id: string) => entry(id, { kind: 'claude', text: whole(id) });
const view = (entries: ConversationEntry[], isLive = true) => (
  <MessageScroller label="Conversation" isGrowing={false} onJump={() => {}}>
    <ConversationRows
      taskId="t1"
      cwd="/p"
      entries={entries}
      rows={toRows(entries, false)}
      from={0}
      days={new Map()}
      isLive={isLive}
      isAwake
    />
  </MessageScroller>
);

beforeEach(() => void drawn.splice(0));

it('draws only what a recorded line brought or changed', () => {
  const call = entry('call', {
    ...{ kind: 'tool', callId: 'c1', name: 'Bash' },
    input: { title: '', command: whole('npm test'), text: whole('') },
  });
  const old = [says('a'), says('b'), call];
  const next = says('c');
  const { rerender } = render(view(old));
  drawn.splice(0);
  rerender(view([...old, next]));
  expect(new Set(drawn)).toEqual(new Set(['c:0']));
  drawn.splice(0);
  const result = entry('result', {
    ...{ kind: 'result', callId: 'c1', outcome: 'done', output: whole('all pass') },
    ...{ patches: [], taskId: null },
  });
  rerender(view([...old, next, result]));
  expect(new Set(drawn)).toEqual(new Set(['call:0']));
});

it('draws them all as the turn ends, which a call with no result goes by', () => {
  const old = [says('a'), says('b')];
  const { rerender } = render(view(old));
  drawn.splice(0);
  rerender(view(old, false));
  expect(new Set(drawn)).toEqual(new Set(['a:0', 'b:0']));
});
