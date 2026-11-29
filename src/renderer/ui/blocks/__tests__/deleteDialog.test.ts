import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DeleteDialog } from '../DeleteDialog';
import { tags, type Tag } from '@renderer/ui/__tests__/helpers/markup';

// Radix's dialog portals its card, which a static render leaves out; here the
// card renders in place. Esc and an outside click held while busy, and the
// focus, are checked over CDP (scripts/smoke/dialogs.mjs).
vi.mock('@renderer/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Modal: ({ children }: { children: ReactNode }) => children,
  DialogTitle: (props: object) => createElement('h2', props),
  useModalClose: () => () => {},
}));

type Props = Parameters<typeof DeleteDialog>[0];
const dialog = (props: Partial<Props> = {}) =>
  createElement(DeleteDialog, {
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
    onClose: () => {},
    ...props,
  });
const isOff = (t: Tag) => 'disabled' in t.attrs || t.attrs['aria-disabled'] === 'true';
const buttons = (props: Partial<Props> = {}) =>
  tags(dialog(props)).filter((t) => t.name === 'button');

describe('DeleteDialog', () => {
  it('confirm is disabled while busy', () => {
    const busy = buttons({ busy: true });
    // The ✕, the two checkboxes, Cancel and Delete: every one off while it runs.
    expect(busy).toHaveLength(5);
    expect(busy.every(isOff)).toBe(true);
    expect(buttons().some(isOff)).toBe(false);
  });

  it('each option is a checkbox with its note', () => {
    const boxes = tags(dialog()).filter((t) => t.attrs.role === 'checkbox');
    expect(boxes.map((b) => b.attrs['aria-checked'])).toEqual(['true', 'false']);
    // Each checkbox sits inside the label that names it; a note follows the words.
    const labels = [...renderToStaticMarkup(dialog()).matchAll(/<label[^>]*>(.*?)<\/label>/g)].map(
      ([, inner = '']) => ({
        checkbox: /<button[^>]*role="checkbox"/.test(inner),
        text: inner.replace(/<[^>]+>/g, ''),
      }),
    );
    expect(labels).toEqual([
      { checkbox: true, text: 'Delete the worktree folder worktrees/theme' },
      { checkbox: true, text: 'Delete the local branch' },
    ]);
  });
});
