import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { BadgeButton } from '@renderer/ui/primitives';
import { Dot, PickList } from '@renderer/ui/components';
import { Section, Line } from '../GalleryParts';

const LABELS = [
  { value: 'bug', label: 'bug', color: '#d73a4a' },
  { value: 'enhancement', label: 'enhancement', color: '#a2eeef' },
  { value: 'good first issue', label: 'good first issue', color: '#7057ff' },
  { value: 'wontfix', label: 'wontfix', color: '#ffffff' },
];
const PEOPLE = ['Anyone', 'Me', 'No one', 'ana', 'bo'].map((name) => ({
  value: name,
  label: name,
}));

/** A list of several picks, one of a single pick, and one still read and one that failed. */
export function PickLists() {
  const [labels, setLabels] = React.useState<string[]>(['bug']);
  const [person, setPerson] = React.useState(['Anyone']);
  return (
    <Section title="PickList">
      <Line>
        <PickList
          label="Labels"
          placeholder="Search labels"
          options={LABELS}
          value={labels}
          onValueChange={setLabels}
          multiple
          renderOption={({ label, color }) => (
            <>
              <Dot tone="neutral" size="md" color={color} ringed />
              <span className="truncate">{label}</span>
            </>
          )}
        >
          <BadgeButton>
            Labels: {labels.length}
            <ChevronDown size={12} strokeWidth={1.8} />
          </BadgeButton>
        </PickList>
        <PickList
          label="Assigned to"
          placeholder="Search people"
          options={PEOPLE}
          value={person}
          onValueChange={setPerson}
        >
          <BadgeButton>
            {person[0]}
            <ChevronDown size={12} strokeWidth={1.8} />
          </BadgeButton>
        </PickList>
        <PickList
          label="Read"
          placeholder="Search"
          options={[]}
          loading
          value={[]}
          onValueChange={() => {}}
        >
          <BadgeButton>Loading</BadgeButton>
        </PickList>
        <PickList
          label="Failed"
          placeholder="Search people"
          options={PEOPLE.slice(0, 3)}
          error="Could not read the rest: offline"
          value={['Me']}
          onValueChange={() => {}}
        >
          <BadgeButton>Failed</BadgeButton>
        </PickList>
      </Line>
    </Section>
  );
}
