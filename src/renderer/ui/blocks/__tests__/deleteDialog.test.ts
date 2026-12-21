import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DeleteDialogContent, runDelete } from '../DeleteDialog';
import { tags, type Tag } from '@renderer/ui/__tests__/helpers/markup';

// The content outside Radix's dialog, which a static render leaves out (it
// portals). Esc and an outside click held while the delete runs, and the
// focus, are checked over CDP (scripts/smoke/dialogs.mjs).
vi.mock('@renderer/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DialogTitle: (props: object) => createElement('h2', props),
  useModalClose: () => () => {},
}));

type Props = Parameters<typeof DeleteDialogContent>[0];
const content = (props: Partial<Props> = {}) =>
  createElement(DeleteDialogContent, {
    title: 'Delete task?',
    subject: 'Theme the scrollbars',
    options: [
      {
        label: 'Delete the worktree folder',
        note: 'worktrees/theme',
        checked: true,
        onCheckedChange: () => {},
      },
      { label: 'Delete the local branch', checked: false, onCheckedChange: () => {} },
    ],
    busy: false,
    onConfirm: () => {},
    ...props,
  });
const isOff = (t: Tag) => 'disabled' in t.attrs || t.attrs['aria-disabled'] === 'true';
const buttons = (props: Partial<Props> = {}) =>
  tags(content(props)).filter((t) => t.name === 'button');

describe('DeleteDialog', () => {
  it('confirm is disabled while busy', () => {
    const busy = buttons({ busy: true });
    // The ✕, the two checkboxes, Cancel and Delete: every one off while it runs.
    expect(busy).toHaveLength(5);
    expect(busy.every(isOff)).toBe(true);
    expect(buttons().some(isOff)).toBe(false);
  });

  it('each option is a checkbox with its note', () => {
    const boxes = tags(content()).filter((t) => t.attrs.role === 'checkbox');
    expect(boxes.map((b) => b.attrs['aria-checked'])).toEqual(['true', 'false']);
    // Each checkbox sits inside the label that names it; a note follows the words.
    const labels = [...renderToStaticMarkup(content()).matchAll(/<label[^>]*>(.*?)<\/label>/g)].map(
      ([, inner = '']) => ({
        checkbox: /<button[^>]*role="checkbox"/.test(inner),
        text: inner.replace(/<[^<>]+>/g, ''),
      }),
    );
    expect(labels).toEqual([
      { checkbox: true, text: 'Delete the worktree folder worktrees/theme' },
      { checkbox: true, text: 'Delete the local branch' },
    ]);
  });

  it('is busy while the delete runs, and not after it', async () => {
    const seen: boolean[] = [];
    let finish = () => {};
    const run = runDelete(
      () => new Promise<void>((resolve) => (finish = resolve)),
      (busy) => seen.push(busy),
    );
    expect(seen).toEqual([true]);
    finish();
    await run;
    expect(seen).toEqual([true, false]);
  });

  it('reports a delete that throws, and is not busy after it', async () => {
    const report = vi.fn();
    vi.stubGlobal('window', { reportError: report });
    const seen: boolean[] = [];
    const failure = new Error('main went away');
    await expect(
      runDelete(
        () => Promise.reject(failure),
        (busy) => seen.push(busy),
      ),
    ).resolves.toBeUndefined();
    expect(report).toHaveBeenCalledWith(failure);
    expect(seen).toEqual([true, false]);
    vi.unstubAllGlobals();
  });
});
