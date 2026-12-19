import * as React from 'react';
import { Flame, Shield, Zap } from 'lucide-react';
import { OptionPicker } from '@renderer/ui/blocks';
import { Section } from '../GalleryParts';

const APPROVALS = {
  careful: 'Asks before every tool use.',
  quick: 'Asks before shell commands only.',
  reckless: 'Never asks.',
};

/** An `OptionPicker` row: its ⓘ follows the pick; Reckless is off, with why. */
export function OptionPickers() {
  const [approval, setApproval] = React.useState<keyof typeof APPROVALS>('careful');
  return (
    <Section title="OptionPicker">
      <OptionPicker<keyof typeof APPROVALS>
        label="Approval"
        icon={Shield}
        value={approval}
        options={[
          { value: 'careful', label: 'Careful' },
          { value: 'quick', label: 'Quick', icon: Zap },
          {
            value: 'reckless',
            label: 'Reckless',
            icon: Flame,
            disabled: true,
            disabledReason: 'Off in this folder.',
          },
        ]}
        hintFor={(v) => APPROVALS[v]}
        note="Applies from the next session."
        onChange={setApproval}
      />
    </Section>
  );
}
