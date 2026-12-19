import { ScrollRail, type RailSpanTone, type RailTick } from '@renderer/ui/components';
import { toast } from '@renderer/platform';
import { Section } from '../GalleryParts';

const RAIL_TICKS: [RailTick, number, number, string][] = [
  ['faint', 0.15, 0, 'L12 · @ana: Resolved thread'],
  ['strong', 0.4, 0.05, 'L48 · @ana: Unresolved thread'],
  ['hollow', 0.62, 0, 'L80 · Note to agent: Check the guard'],
  ['solid', 0.85, 0.02, 'L110 · Comment: Rename this'],
];

const RAIL_SPANS: [RailSpanTone, number, number, string][] = [
  ['add', 0.1, 0.12, 'Added L10–24'],
  ['del', 0.3, 0, 'Removed after L36'],
  ['mod', 0.38, 0.06, 'Changed L44–50'],
  ['add', 0.8, 0.08, 'Added L102–112'],
];

export function Rails() {
  return (
    <Section title="ScrollRail">
      <div className="relative h-40 rounded-md bg-ground">
        <ScrollRail
          aria-label="Review marks"
          height={160}
          marks={RAIL_TICKS.map(([tick, at, size, label]) => ({
            key: label,
            tick,
            at,
            size,
            label,
            onSelect: () => toast.info(label),
          }))}
          spans={RAIL_SPANS.map(([tone, at, size, label]) => ({
            key: label,
            tone,
            at,
            size,
            label,
            onSelect: () => toast.info(label),
          }))}
        />
      </div>
    </Section>
  );
}
