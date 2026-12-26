import * as React from 'react';
import { ChoiceCards } from '@renderer/ui/components';
import { Section } from '../GalleryParts';

/** Two cards with all they can say, and one with only its name. */
export function Choices() {
  const [value, setValue] = React.useState('personal');
  return (
    <Section title="ChoiceCards">
      <ChoiceCards
        aria-label="Account"
        value={value}
        onPick={setValue}
        options={[
          {
            value: 'personal',
            title: 'Personal',
            detail: 'Where new tasks start',
            aside: ['5-hour 23%', 'Weekly 61%'],
          },
          { value: 'work', title: 'Work' },
        ]}
      />
    </Section>
  );
}
