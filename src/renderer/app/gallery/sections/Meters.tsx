import { Meter } from '@renderer/ui/primitives';
import { usageColor } from '@renderer/features/usage';
import { Section } from '../GalleryParts';

export function Meters() {
  return (
    <Section title="Meter">
      {[0, 70, 90].map((v) => (
        <Meter key={v} label={`Usage ${v}%`} value={v} color={usageColor(v)} detail="resets 4h" />
      ))}
      <Meter label="Session context" value={62} />
      <Meter value={35} role="progressbar" aria-label="Downloading" />
      <Meter value={70} tone="work" size="sm" aria-label="Context" />
    </Section>
  );
}
