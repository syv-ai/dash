import * as React from 'react';
import { Archive, Copy, Folder, Plus, Search, Settings, Trash2 } from 'lucide-react';
import { Button, Kbd, Tooltip } from '@renderer/ui/primitives';
import { Tree, TreeRow, ownNode } from '@renderer/ui/blocks';
import { IconButton, LIST_ROW_PX } from '@renderer/ui/components';
import { Section, Line } from '../GalleryParts';

export function Buttons({ pinned }: { pinned: boolean }) {
  return (
    <Section title="Button · IconButton · Tooltip · Kbd">
      <Line>
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Delete</Button>
      </Line>
      <Line>
        <Button variant="pill">Save</Button>
        <Button variant="pill" disabled>
          Saving…
        </Button>
      </Line>
      <Line>
        <Button size="sm">Commit</Button>
        <Button size="sm" variant="secondary">
          <Plus size={14} strokeWidth={1.8} />
          New task
        </Button>
        <Button size="sm" variant="ghost">
          Cancel
        </Button>
        <Button size="sm" disabled>
          Disabled
        </Button>
      </Line>
      <Line>
        <IconButton title="Settings">
          <Settings size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Copy" size="sm">
          <Copy size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Delete" variant="destructive">
          <Trash2 size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Unavailable while running" disabled>
          <Archive size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Projects" pressed>
          <Folder size={14} strokeWidth={1.8} />
        </IconButton>
        <Button size="icon" variant="secondary" aria-label="Search">
          <Search size={14} strokeWidth={1.8} />
        </Button>
        <Tooltip
          content={{ title: 'Close editor', shortcut: ['⌘', 'W'] }}
          side="top"
          open={pinned || undefined}
        >
          <Button size="sm" variant="ghost">
            Shortcut
          </Button>
        </Tooltip>
        <Tooltip content="Open in editor" side="right" open={pinned || undefined}>
          <Button size="sm" variant="ghost">
            Tooltip
          </Button>
        </Tooltip>
        <Tooltip
          content={{
            title: '5-hour limit',
            shortcut: ['⌘', 'U'],
            body: 'Resets with the window; the next message after starts one.',
            lines: [
              { label: 'Used', value: '42%' },
              { label: 'Resets', value: 'Thu 26/11/2026, 09:00 (in 3h 12m)' },
            ],
          }}
          side="bottom"
          open={pinned || undefined}
        >
          <Button size="sm" variant="ghost">
            Rich tooltip
          </Button>
        </Tooltip>
      </Line>
      <Line>
        <span className="text-sm text-ink-2">Search</span>
        <Kbd>⌘K</Kbd>
        <Kbd>⇧</Kbd>
        <Kbd>Esc</Kbd>
      </Line>
      <IconButtonsInRow />
    </Section>
  );
}

/**
 * IconButtons in a clickable row, as a tree row holds them (a sidebar task):
 * the row counts what it hears. A disabled one's click and Enter stop at it;
 * an enabled one's reach the row, which is the caller's to stop (checked over
 * CDP, scripts/smoke/buttons.mjs).
 */
function IconButtonsInRow() {
  const [heard, setHeard] = React.useState(0);
  const hear = () => setHeard((n) => n + 1);
  return (
    <Tree
      rows={HEARING_ROWS}
      nodeOf={ownNode}
      isSelected={() => false}
      onToggle={() => {}}
      estimateSize={() => LIST_ROW_PX.sm}
      className="h-8"
      aria-label="A clickable row"
      renderRow={(_, ctx) => (
        <TreeRow
          ctx={ctx}
          size="sm"
          data-heard={heard}
          onActivate={hear}
          trailing={
            <>
              <IconButton title="Archive (unavailable)" size="sm" disabled>
                <Archive size={14} strokeWidth={1.8} />
              </IconButton>
              <IconButton title="Open folder" size="sm">
                <Folder size={14} strokeWidth={1.8} />
              </IconButton>
            </>
          }
        >
          <span className="tabular-nums">A clickable row, heard {heard}</span>
        </TreeRow>
      )}
    />
  );
}

const HEARING_ROWS = [{ key: 'row', depth: 0, focusable: true }];
