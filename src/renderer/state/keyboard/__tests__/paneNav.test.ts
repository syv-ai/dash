import { describe, expect, it } from 'vitest';
import { paneInDirection, walkOrder, type PaneBox } from '../paneNav';

const box = (
  id: string,
  kind: PaneBox['kind'],
  left: number,
  top: number,
  right: number,
  bottom: number,
): PaneBox => ({ id, kind, rect: { left, top, right, bottom } });

// The app sidebar | the agent | two editor groups | the list over the drawer.
const LAYOUT: readonly PaneBox[] = [
  box('appSidebar', 'appSidebar', 0, 0, 200, 1000),
  box('agent', 'agentTerminal', 200, 0, 600, 1000),
  box('editor:0', 'editor', 600, 0, 900, 1000),
  box('editor:1', 'editor', 900, 0, 1200, 1000),
  box('list', 'sidebarList', 1200, 0, 1500, 700),
  box('drawer', 'shellDrawer', 1200, 700, 1500, 1000),
];

describe('paneInDirection', () => {
  it('is the nearest pane that way, overlapping on the cross axis', () => {
    expect(paneInDirection(LAYOUT, 'agent', 'right')).toBe('editor:0');
    expect(paneInDirection(LAYOUT, 'agent', 'left')).toBe('appSidebar');
    expect(paneInDirection(LAYOUT, 'list', 'down')).toBe('drawer');
    expect(paneInDirection(LAYOUT, 'drawer', 'up')).toBe('list');
    expect(paneInDirection(LAYOUT, 'drawer', 'left')).toBe('editor:1');
  });

  it('prefers the pane sharing more of the edge when two adjoin', () => {
    expect(paneInDirection(LAYOUT, 'editor:1', 'right')).toBe('list');
  });

  it('is null with no pane that way', () => {
    expect(paneInDirection(LAYOUT, 'list', 'right')).toBeNull();
    expect(paneInDirection(LAYOUT, 'agent', 'up')).toBeNull();
    expect(paneInDirection(LAYOUT, 'nowhere', 'left')).toBeNull();
  });

  it('falls back to the nearest by centre when none overlaps', () => {
    const offset = [
      box('a', 'agentTerminal', 0, 0, 100, 100),
      box('b', 'editor', 200, 300, 300, 400),
    ];
    expect(paneInDirection(offset, 'a', 'right')).toBe('b');
    expect(paneInDirection(offset, 'a', 'down')).toBe('b');
  });
});

describe('walkOrder', () => {
  it('goes agent, editor groups left to right, list, drawer, without the app sidebar', () => {
    expect(walkOrder([...LAYOUT].reverse())).toEqual([
      'agent',
      'editor:0',
      'editor:1',
      'list',
      'drawer',
    ]);
  });

  it('skips what is not shown', () => {
    const noEditor = LAYOUT.filter((b) => b.kind !== 'editor');
    expect(walkOrder(noEditor)).toEqual(['agent', 'list', 'drawer']);
  });

  it('puts details where the list would be', () => {
    const details = LAYOUT.map((b) =>
      b.id === 'list' ? box('details', 'details', 1200, 0, 1500, 700) : b,
    );
    expect(walkOrder(details)).toEqual(['agent', 'editor:0', 'editor:1', 'details', 'drawer']);
  });
});
