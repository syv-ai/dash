import { describe, it, expect } from 'vitest';
import { marked, type Tokens } from 'marked';
import type { LinkedItem } from '../types';
import { buildTaskContext, formatTaskContextPrompt, relinkTaskContext } from '../taskContext';

const issue = (id: number): LinkedItem => ({
  provider: 'github',
  id,
  title: `Issue ${id}`,
  url: `https://github.com/acme/app/issues/${id}`,
});

describe('relinkTaskContext', () => {
  it("replaces the old items' block, keeping the task's own context", () => {
    const stored = buildTaskContext('Use pnpm.', [issue(1)]);
    const next = relinkTaskContext(stored, [issue(1)], [issue(1), issue(2)]);
    expect(next).toBe(`Use pnpm.\n\n${formatTaskContextPrompt([issue(1), issue(2)])}`);
  });

  it('adds a block to a task that had no context or items', () => {
    expect(relinkTaskContext(null, [], [issue(3)])).toBe(formatTaskContextPrompt([issue(3)]));
    expect(relinkTaskContext('Be brief.', [], [issue(3)])).toBe(
      `Be brief.\n\n${formatTaskContextPrompt([issue(3)])}`,
    );
  });

  it('adds only the new items when the stored context no longer ends with the old block', () => {
    const stored = `${buildTaskContext('Use pnpm.', [issue(1)])}\n\nAlso: keep it small.`;
    const next = relinkTaskContext(stored, [issue(1)], [issue(1), issue(2)]);
    expect(next).toBe(`${stored}\n\n${formatTaskContextPrompt([issue(2)])}`);
    expect(next.split('Issue 1').length - 1).toBe(1);
  });
});

describe('formatTaskContextPrompt', () => {
  it('gives the items and no ask of its own: the person writes that', () => {
    const block = formatTaskContextPrompt([
      { ...issue(1), body: 'Login fails on Safari.' } as LinkedItem,
    ]);
    expect(block).toBe(
      "I'm working on the following GitHub issue(s):\n\n## Issue #1: Issue 1\nLogin fails on Safari.",
    );
  });

  it('puts the context prompt first, so a slash command in it leads the message', () => {
    expect(buildTaskContext('/review ', [issue(1)])).toMatch(/^\/review\n\n/);
  });
});

describe("a work item's text in the context block", () => {
  const workItem = (description: string): LinkedItem => ({
    provider: 'ado',
    id: 5,
    title: 'Story',
    url: 'https://dev.azure.com/o/p/_workitems/edit/5',
    type: 'User Story',
    state: 'Active',
    description,
    acceptanceCriteria: 'It saves.',
  });

  it("says only its title, and that it couldn't be read, where Dash couldn't read it", () => {
    const unread = { ...workItem('stale'), tags: ['t'], textUnread: true } as LinkedItem;
    expect(formatTaskContextPrompt([unread])).toBe(
      "I'm working on the following Azure DevOps work item(s):\n\n" +
        '## Work Item #5: Story\n' +
        "Dash couldn't read its text; it is at https://dev.azure.com/o/p/_workitems/edit/5",
    );
  });

  it('is cut to its share with an ellipsis', () => {
    const block = formatTaskContextPrompt([workItem('word '.repeat(1000))])!;
    const [, description] = /### Description\n([^]*)\n### Acceptance Criteria/.exec(block)!;
    expect(description!.length).toBeLessThanOrEqual(2000);
    expect(description).toMatch(/word…$/);
  });

  it('closes a code block the cut lands in, so the rest is not read as code', () => {
    const block = formatTaskContextPrompt([
      workItem(`Repro:\n\n~~~~ts\n${'call();\n'.repeat(400)}~~~~\nThen it fails.`),
    ])!;
    expect(block).toMatch(/…\n~~~~\n### Acceptance Criteria\nIt saves\.$/);
    const [, description] = /### Description\n([^]*)\n### Acceptance Criteria/.exec(block)!;
    expect(description!.length).toBeLessThanOrEqual(2000);
  });
});

describe('a code block a linked item leaves open', () => {
  const withBody = (body: string): LinkedItem => ({ ...issue(1), body }) as LinkedItem;
  const descriptionOf = (block: string) =>
    /### Description\n([^]*)\n### Acceptance Criteria/.exec(block)![1]!;
  const workItem = (description: string): LinkedItem => ({
    provider: 'ado',
    id: 5,
    title: 'Story',
    url: 'u',
    type: 'Bug',
    state: 'New',
    description,
    acceptanceCriteria: 'It saves.',
  });

  it('is closed though the text fits whole, so the next item is not read as code', () => {
    const block = formatTaskContextPrompt([withBody('Repro:\n```\nsave()'), issue(2)])!;
    expect(block).toContain('Repro:\n```\nsave()\n```\n\n## Issue #2');
  });

  it('is closed as far in as it opened, so a block in a list item ends in the item', () => {
    const headings = (block: string) =>
      marked
        .lexer(block)
        .filter((token): token is Tokens.Heading => token.type === 'heading')
        .map((heading) => heading.text);
    const whole = formatTaskContextPrompt([withBody('- step\n\n  ```\n  save()'), issue(2)])!;
    expect(headings(whole)).toContain('Issue #2: Issue 2');
    const cut = formatTaskContextPrompt([
      workItem(`- step\n\n  ~~~\n${'  call();\n'.repeat(400)}`),
    ])!;
    expect(headings(cut)).toContain('Acceptance Criteria');
  });

  it("is cut before when its fence is too long to repeat in the room, and never to ''", () => {
    const backticks = descriptionOf(formatTaskContextPrompt([workItem('`'.repeat(3000))])!);
    expect(backticks).toBe('…');
    const tildes = descriptionOf(
      formatTaskContextPrompt([workItem(`Intro.\n${'~'.repeat(1500)}\n${'code\n'.repeat(200)}`)])!,
    );
    expect(tildes).toBe('Intro.…');
  });
});
