import * as React from 'react';
import { GitMerge } from 'lucide-react';
import { HoverCard } from '@renderer/ui/primitives';
import { ListRow } from '@renderer/ui/components';
import { noop, Section } from '../GalleryParts';

/** Hover a row (or tab to it) to open its card; the count shows `onOpen`. */
export function HoverCards() {
  const [opens, setOpens] = React.useState(0);
  return (
    <Section title="HoverCard">
      <HoverCard
        onOpen={() => setOpens((n) => n + 1)}
        footer={<div className="type-caption">a1b2c3d · Ann Reviewer · 2h</div>}
        content={
          <>
            <div className="type-heading">Build the primitives on Radix</div>
            <div className="type-body">
              The card opens after a short rest, stays while the pointer is on it and never takes
              focus.
            </div>
          </>
        }
      >
        <ListRow size="sm" leading={<GitMerge size={14} strokeWidth={1.8} />} onClick={noop}>
          Hover this commit
        </ListRow>
      </HoverCard>
      <p className="type-caption tabular-nums">Opened {opens} times</p>
    </Section>
  );
}
