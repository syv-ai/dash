import { Bot } from 'lucide-react';
import { Avatar } from '@renderer/ui/primitives';
import { Section, Line } from '../GalleryParts';

export function Avatars() {
  return (
    <Section title="Avatar">
      <Line>
        {['Ann Reviewer', 'nthomsencph', 'jo-ann_lee', ''].map((name) => (
          <Avatar key={name} name={name} />
        ))}
        <Avatar name="Claude" icon={Bot} />
      </Line>
    </Section>
  );
}
