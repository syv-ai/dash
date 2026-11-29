import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BannerControls, nodeText } from '../Banner';
import { Button } from '@renderer/ui/primitives';
import { IconButton } from '@renderer/ui/components';

type Props = { children?: React.ReactNode; [key: string]: unknown };

/** The elements of `type` in a rendered tree, depth first. */
function find(node: React.ReactNode, type: unknown): React.ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, type));
  if (!React.isValidElement<Props>(node)) return [];
  return [...(node.type === type ? [node] : []), ...find(node.props.children, type)];
}

/** Clicks a found button; throws when it isn't there. */
function press(el: React.ReactElement<Props> | undefined): void {
  if (!el) throw new Error('no such button');
  (el.props.onClick as () => void)();
}

describe('BannerControls', () => {
  it('renders each action as a text button that calls it', () => {
    const overwrite = vi.fn();
    const cancel = vi.fn();
    const tree = BannerControls({
      actions: [
        { label: 'Overwrite', onAction: overwrite, variant: 'destructive' },
        { label: 'Reload from disk', onAction: () => {} },
        { label: 'Cancel', onAction: cancel, variant: 'ghost' },
      ],
    });
    const buttons = find(tree, Button);
    expect(buttons.map((b) => [b.props.children, b.props.variant])).toEqual([
      ['Overwrite', 'destructive'],
      ['Reload from disk', 'secondary'],
      ['Cancel', 'ghost'],
    ]);
    press(buttons[0]);
    press(buttons[2]);
    expect(overwrite).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(find(tree, IconButton)).toEqual([]);
  });

  it('adds the ✕ last, named by its label, when it can be dismissed', () => {
    const onDismiss = vi.fn();
    const tree = BannerControls({
      actions: [{ label: 'Retry', onAction: () => {} }],
      dismiss: { label: 'Exit review', onDismiss },
    });
    const [x] = find(tree, IconButton);
    expect(x?.props.title).toBe('Exit review');
    press(x);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('renders nothing with no actions and no ✕', () => {
    expect(BannerControls({})).toBeNull();
    expect(BannerControls({ actions: [] })).toBeNull();
  });
});

describe('nodeText', () => {
  it('is the text a label renders, through its elements', () => {
    const label = ['Reviewing PR ', React.createElement('span', { key: 'n' }, '#', 412)];
    expect(nodeText(label)).toBe('Reviewing PR #412');
    expect(nodeText(['Couldn’t save: ', 'EACCES', null, false])).toBe('Couldn’t save: EACCES');
  });
});
