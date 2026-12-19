import * as React from 'react';
import { ViewPanel, ViewTabs, folderSheet } from '@renderer/ui/blocks';
import { Segmented } from '@renderer/ui/components';
import { cn } from '@renderer/lib';
import { Section } from '../GalleryParts';

type GalleryFilter = 'changed' | 'all' | 'staged' | 'stash';

type GalleryView = 'files' | 'history' | 'agent';

const GALLERY_VIEWS: GalleryView[] = ['files', 'history', 'agent'];

/** A segmented row at 320px and at the 56px rail, with counts and a disabled
 *  option; the view tabs in both looks, counting reselects (the double click
 *  that toggles the task sidebar). `scripts/smoke/tabs.mjs` drives them. */
export function Switches() {
  const [filter, setFilter] = React.useState<GalleryFilter>('changed');
  const [view, setView] = React.useState<GalleryView>('files');
  const [reselected, setReselected] = React.useState(0);
  const filters = [
    { value: 'changed' as const, label: 'Changed', count: 4 },
    { value: 'all' as const, label: 'All files' },
    { value: 'staged' as const, label: 'Staged', count: 12, countLabel: 'Staged files' },
    { value: 'stash' as const, label: 'Stash', disabled: true, title: 'Nothing stashed' },
  ];
  const views = [
    { value: 'files' as const, label: 'Files', count: 3 },
    { value: 'history' as const, label: 'History' },
    { value: 'agent' as const, label: 'Agent' },
  ];
  const reselect = () => setReselected((n) => n + 1);
  return (
    <Section title="Segmented · ViewTabs">
      <div data-gallery-fit className="w-80">
        <Segmented
          value={filter}
          onChange={setFilter}
          aria-label="Changes filter"
          options={filters}
        />
      </div>
      <div className="w-14">
        <Segmented value={filter} onChange={setFilter} aria-label="Rail filter" options={filters} />
      </div>
      <div className="flex flex-col">
        <div className="relative z-10 -mb-px flex h-9">
          <ViewTabs
            variant="folder"
            aria-label="Folder views"
            value={view}
            onChange={setView}
            onReselect={reselect}
            options={views}
          />
        </div>
        <div className={cn('h-12 p-3', folderSheet)}>
          <ViewPanel value={view} order={GALLERY_VIEWS} onChange={setView}>
            <span className="type-body">{view}</span>
          </ViewPanel>
        </div>
      </div>
      <div className="flex h-9 items-center">
        <ViewTabs
          variant="pill"
          aria-label="Pill views"
          value={view}
          onChange={setView}
          onReselect={reselect}
          options={views}
        />
      </div>
      <span data-gallery-reselected={reselected} className="type-caption">
        Reselected {reselected} times
      </span>
    </Section>
  );
}
