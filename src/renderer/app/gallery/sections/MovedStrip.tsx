import * as React from 'react';
import { Button } from '@renderer/ui/primitives';
import { PillTab, PillTabIndicator } from '@renderer/ui/blocks';
import { MovableSlot, useMovable } from '@renderer/ui/components';
import { Section, Strip } from '../GalleryParts';

/** A pill strip that moves between two `MovableSlot`s of one width (no resize
 *  to hear), rendered again in the same commit: its indicator places while the
 *  strip is out of the document, so it must look again next frame.
 *  `scripts/smoke/tabs.mjs` drives it. */
export function MovedStrip() {
  const [left, setLeft] = React.useState(true);
  // Before the slots, so its layout effects run while the strip is out.
  const moved = useMovable(
    <Strip label="Moved strip" value="dev">
      <PillTabIndicator active="dev" />
      <PillTab value="dev">dev</PillTab>
      <PillTab value="api">api</PillTab>
    </Strip>,
  );
  return (
    <Section title="MovableSlot">
      {moved.portal}
      <div className="flex items-center gap-4">
        <div className="w-40">{left && <MovableSlot host={moved.host} />}</div>
        <div className="w-40">{!left && <MovableSlot host={moved.host} />}</div>
        <Button variant="secondary" size="sm" onClick={() => setLeft((l) => !l)}>
          Move strip
        </Button>
      </div>
    </Section>
  );
}
