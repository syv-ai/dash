import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CommitRow } from '../commitGraph/CommitRow';
import { tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what a commit graph row puts in the Tab order. The arrow
// keys, Enter and the focus moving are checked over CDP (scripts/smoke/commitGraph.mjs),
// whose fixture has no forge remote, so its rows have no links to gate.
type Props = Parameters<typeof CommitRow>[0];
const noop = () => {};
const row = (tabStop: boolean) =>
  createElement(CommitRow, {
    graphCommit: {
      commit: {
        hash: 'abc1234def',
        shortHash: 'abc1234',
        parents: [],
        authorName: 'Ada',
        authorDate: 0,
        subject: 'Add the thing',
        refs: [{ name: 'feature', type: 'local' }],
      },
      lane: 0,
      laneColor: 0,
      connections: [],
    },
    selected: false,
    taskBranches: new Map([['feature', { id: 't1', name: 'Task 1', useWorktree: true }]]),
    refColors: new Map([['feature', 0]]),
    githubRepoUrl: 'https://github.com/acme/app',
    tabStop,
    rowRef: noop,
    onFocusRow: noop,
    onSelectTask: noop,
    onClick: noop,
    now: 0,
  } satisfies Props);

/** The row's subject button, and its other controls: the task badge and
 *  the author and hash links. */
const controls = (tabStop: boolean) => {
  const all = tags(row(tabStop)).filter((t) => t.name === 'button' || t.name === 'a');
  const subject = all.find((t) => 'data-key' in t.attrs)!;
  return { subject, inner: all.filter((t) => t !== subject) };
};

describe('CommitRow: the Tab order', () => {
  it('is a list item whose subject is its button', () => {
    const [item] = tags(row(true));
    expect(item?.attrs.role).toBe('listitem');
    expect(controls(true).subject).toMatchObject({
      name: 'button',
      attrs: { 'data-key': 'abc1234def', 'aria-expanded': 'false' },
    });
  });

  it('a row that is not the tab stop keeps its subject, badge and links out of it', () => {
    const { subject, inner } = controls(false);
    expect(subject.attrs.tabindex).toBe('-1');
    expect(inner.map((t) => t.name).sort()).toEqual(['a', 'a', 'button']);
    expect(inner.map((t) => t.attrs.tabindex)).toEqual(['-1', '-1', '-1']);
  });

  it('the tab-stop row puts its subject, then its badge and links, in it', () => {
    const { subject, inner } = controls(true);
    expect(subject.attrs.tabindex).toBe('0');
    expect(inner).toHaveLength(3);
    expect(inner.every((t) => t.attrs.tabindex !== '-1')).toBe(true);
  });
});
