import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Pin, X } from 'lucide-react';
import { FolderTab, FolderTabIndicator, folderStripSlot } from '@renderer/ui/blocks';
import { stepTab, useWheelTabSwitch } from '@renderer/ui/hooks';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
} from '@renderer/ui/primitives';
import { cn, formatBinding } from '@renderer/lib';
import { useSettings } from '@renderer/state/settings';
import { dirtyVersion, isDirty, subscribeDirty, workingUri } from './models';
import { absolutePath } from '@renderer/features/files';
import { tabsInScope } from './tabs/editorLayout';

interface Props {
  cwd: string;
  tabs: string[];
  active: string | null;
  /** The preview tab (italic): the next file opened in passing replaces it. */
  preview: string | null;
  /** The group "open" and the keyboard act on. */
  focused: boolean;
  onSelect(path: string): void;
  /** Close these tabs (one, or a "Close others/to the right/all"). */
  onClose(paths: string[]): void;
  /** Keep the preview tab open (double-click, or "Keep open"). */
  onPin(path: string): void;
  /** Before the tabs (the file tree's toggle). */
  leading?: ReactNode;
  /** At the strip's end, right-aligned: the editor's actions. */
  trailing?: ReactNode;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The active tab's ref: kept in sight in a strip that scrolls. A tab gets it
 *  as it becomes active (React attaches a ref that appears), so this runs
 *  once per change of tab, as it mounts or turns active. */
function scrollIntoSight(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** A group's open files as folder tabs over its sheet (the active one opens
 *  into it), with a dirty dot on unsaved ones and the preview tab in italics;
 *  right-click for keep/close commands. The strip overlaps the sheet by 1px so the
 *  active tab covers the sheet's top edge where they join. The open folder's
 *  shape slides from tab to tab (`TabIndicator`); a sideways scroll over a
 *  strip whose tabs all fit steps to the next or previous file (one that
 *  overflows scrolls instead). */
export function EditorTabStrip({
  cwd,
  tabs,
  active,
  preview,
  focused,
  onSelect,
  onClose,
  onPin,
  leading,
  trailing,
}: Props) {
  useSyncExternalStore(subscribeDirty, dirtyVersion);
  const closeBinding = useSettings((s) => s.keybindings.closeEditorTab);
  const trackRef = useRef<HTMLDivElement>(null);

  useWheelTabSwitch(trackRef, (step) => {
    const next = active === null ? undefined : stepTab(tabs, active, step);
    if (next !== undefined) onSelect(next);
  });

  return (
    <div className="@container/strip relative z-10 -mb-px flex h-9 shrink-0 items-center gap-0.5 pr-1">
      {leading && <div className={folderStripSlot}>{leading}</div>}
      {/* Margins, not padding, keep tabs off the sheet's 12px corners so a
          tab only ever meets its flat edge, scrolled or not: ml-3 (ml-1 after
          the leading toggle, which clears it already); mr-2 plus the pr-1. */}
      <div
        ref={trackRef}
        role="tablist"
        aria-label="Open files"
        className={cn(
          // Positioned: the open folder's shape scrolls with the tabs.
          'scrollbar-none relative mr-2 flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto',
          leading ? 'ml-1' : 'ml-3',
        )}
      >
        <FolderTabIndicator active={active} />
        {tabs.map((path) => {
          // A file shows its name (its path on hover).
          const title = path;
          const label = basename(path);
          const dirty = isDirty(workingUri(absolutePath(cwd, path)));
          const isActive = path === active;
          const isPreview = path === preview;
          return (
            <ContextMenu key={path}>
              <ContextMenuTrigger asChild>
                <FolderTab
                  ref={isActive ? scrollIntoSight : undefined}
                  title={isPreview ? `${title} (preview)` : title}
                  active={isActive}
                  muted={!focused}
                  onSelect={() => onSelect(path)}
                  onDoubleClick={() => onPin(path)}
                  onClose={() => onClose([path])}
                  closeLabel={`Close ${title}`}
                  indicator={
                    <span
                      aria-label={dirty ? 'Unsaved changes' : undefined}
                      className={`size-1.5 rounded-full ${dirty ? 'bg-ink-2' : ''}`}
                    />
                  }
                >
                  <span className={isPreview ? 'italic' : undefined}>{label}</span>
                </FolderTab>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItems
                  items={[
                    {
                      label: 'Keep open',
                      icon: Pin,
                      disabled: !isPreview,
                      onSelect: () => onPin(path),
                    },
                    'separator',
                    {
                      label: 'Close',
                      icon: X,
                      shortcut: closeBinding ? formatBinding(closeBinding) : undefined,
                      onSelect: () => onClose([path]),
                    },
                    {
                      label: 'Close others',
                      disabled: tabs.length < 2,
                      onSelect: () => onClose(tabsInScope(tabs, path, 'others')),
                    },
                    {
                      label: 'Close to the right',
                      disabled: path === tabs[tabs.length - 1],
                      onSelect: () => onClose(tabsInScope(tabs, path, 'right')),
                    },
                    {
                      label: 'Close all',
                      onSelect: () => onClose(tabsInScope(tabs, path, 'all')),
                    },
                  ]}
                />
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
      {trailing && <div className={folderStripSlot}>{trailing}</div>}
    </div>
  );
}
