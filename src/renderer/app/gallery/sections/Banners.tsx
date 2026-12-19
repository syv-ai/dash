import { FailMark } from '@renderer/ui/primitives';
import { Banner } from '@renderer/ui/blocks';
import { Overlay } from '@renderer/ui/components';
import { Section, Line } from '../GalleryParts';

/** Banner's tones and actions; Overlay's two tones over a stand-in pane. */
export function Banners() {
  return (
    <Section title="Banner · Overlay">
      <Banner
        tone="warn"
        actions={[
          { label: 'Overwrite', onAction: () => {}, variant: 'destructive' },
          { label: 'Reload from disk', onAction: () => {} },
          { label: 'Cancel', onAction: () => {}, variant: 'ghost' },
        ]}
      >
        This file changed on disk since you opened it.
      </Banner>
      <Banner
        icon={<FailMark />}
        actions={[
          { label: 'Retry', onAction: () => {} },
          { label: 'Dismiss', onAction: () => {}, variant: 'ghost' },
        ]}
      >
        Couldn’t save: EACCES: permission denied
      </Banner>
      <Banner actions={[{ label: 'Open', onAction: () => {} }]}>A neutral banner</Banner>
      <Line>
        <div className="relative h-24 flex-1 overflow-hidden rounded-lg bg-raised">
          <Overlay open>
            <span className="type-caption">Solid</span>
          </Overlay>
        </div>
        <div className="relative flex h-24 flex-1 items-center justify-center overflow-hidden rounded-lg bg-raised">
          <span className="type-caption">Content</span>
          <Overlay open tone="veil" />
        </div>
      </Line>
    </Section>
  );
}
