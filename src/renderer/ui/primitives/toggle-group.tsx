import * as React from 'react';
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';

export type ToggleGroupProps = Omit<
  ToggleGroupPrimitive.ToggleGroupSingleProps,
  'type' | 'value' | 'defaultValue' | 'onValueChange'
> &
  React.RefAttributes<HTMLDivElement> & {
    /** The selected item's value; '' for none. */
    value: string;
    onValueChange: (value: string) => void;
  };

/**
 * One of a few options, on Radix ToggleGroup (`type="single"`): a
 * `radiogroup` of `radio` buttons with `aria-checked`, one Tab stop, and the
 * arrow keys moving between them (wrapping); Space or Enter picks. Always
 * controlled, and one stays picked: pressing the picked item again asks
 * Radix to clear the value, which is ignored.
 */
export function ToggleGroup({ value, onValueChange, ...props }: ToggleGroupProps) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next);
      }}
      {...props}
    />
  );
}

/** One item of a `ToggleGroup`. One that can't be picked but must keep its
 *  tooltip is `aria-disabled` (`disabled` takes no pointer), and the group's
 *  owner ignores its value. */
export const ToggleGroupItem = ToggleGroupPrimitive.Item;
