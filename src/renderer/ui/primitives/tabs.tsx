import * as React from 'react';
import { Tabs as TabsPrimitive } from 'radix-ui';

/** The strip's value, for a tab to know it is the selected one: Radix keeps
 *  its own context private. */
const ValueContext = React.createContext<string | null>(null);

export type TabsProps = Omit<
  React.ComponentProps<typeof TabsPrimitive.List>,
  'defaultValue' | 'dir'
> & {
  /** The selected tab's value; null (or a value no tab has) for none. */
  value: string | null;
  onValueChange: (value: string) => void;
};

/**
 * A strip of tabs, on Radix Tabs: one element, the `tablist` (Radix's root
 * slotted onto its list), holding `TabsTrigger`s anywhere inside it. One Tab
 * stop, on the selected tab; the arrow keys move focus along the tabs
 * (wrapping) without selecting, and Enter or Space selects (manual
 * activation: arrowing along the task sidebar mounts no view on the way); a
 * press selects. Always controlled. No `Tabs.Content`: each view keeps its own
 * mounting (`ViewPanel`).
 */
export function Tabs({ value, onValueChange, onKeyDown, ...props }: TabsProps) {
  return (
    <ValueContext.Provider value={value}>
      <TabsPrimitive.Root
        asChild
        value={value ?? ''}
        onValueChange={onValueChange}
        activationMode="manual"
      >
        <TabsPrimitive.List
          onKeyDown={(e) => {
            onKeyDown?.(e);
            // Space selects a tab (Radix); it doesn't scroll the page too.
            if (e.key === ' ' && (e.target as Element).getAttribute('role') === 'tab') {
              e.preventDefault();
            }
          }}
          {...props}
        />
      </TabsPrimitive.Root>
    </ValueContext.Provider>
  );
}

/** Whether `value` is its strip's selected tab. */
export function useTabSelected(value: string): boolean {
  return React.useContext(ValueContext) === value;
}

/**
 * One tab of a `Tabs`: always the caller's element (`asChild`), so a tab can
 * be a `div` with a close × inside it. Radix gives it `role="tab"`,
 * `aria-selected`, its roving `tabIndex`, and selects it on a press (the
 * primary button, on mousedown) or Enter/Space. No `aria-controls`: there is
 * no tab panel to name; and no `id`, which nothing references and which Radix
 * builds from the value (an editor tab's is a path, no valid id).
 */
export function TabsTrigger(
  props: Omit<React.ComponentProps<typeof TabsPrimitive.Trigger>, 'asChild'>,
) {
  return (
    <TabsPrimitive.Trigger
      asChild
      id={undefined}
      aria-controls={undefined}
      type={undefined}
      {...props}
    />
  );
}
