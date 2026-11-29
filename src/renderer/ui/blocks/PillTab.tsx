import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { focusRing } from '@renderer/ui/primitives';
import { Tab, type TabProps, TabIndicator, useTabActive } from '@renderer/ui/components';

const pillTabVariants = cva(
  cn(
    'group/tab relative flex h-6 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md px-3 select-none transition-colors',
    focusRing,
  ),
  {
    variants: {
      // Plain on the select tint when active; `primary` (Dash speaking, e.g. a
      // wizard) and `service` (a dev server) carry a wash of their own.
      tone: { plain: '', primary: '', service: '' },
      // The active tint is the strip's sliding `TabIndicator`
      // (`PillTabIndicator`), not the tab's own.
      active: { true: 'text-ink', false: 'text-ink-2 hover:text-ink' },
      // A tab that rises in as it mounts (a terminal opened in the drawer).
      arrives: { true: 'drawer-tab-in', false: '' },
    },
    compoundVariants: [
      { tone: 'plain', active: false, className: 'hover:bg-hover' },
      { tone: 'primary', active: false, className: 'bg-btn/10 hover:bg-btn/15' },
      {
        tone: 'service',
        active: false,
        className: 'bg-terminal-service/10 hover:bg-terminal-service/15',
      },
    ],
    defaultVariants: { tone: 'plain', active: false, arrives: false },
  },
);

/** The active tab's tint as a sliding `TabIndicator`: the active tab's tone
 *  (it changes colour as it slides onto a tab of another tone). */
const pillTabIndicator = cva('rounded-md transition-colors', {
  variants: {
    tone: { plain: 'bg-select', primary: 'bg-btn/20', service: 'bg-terminal-service/25' },
  },
  defaultVariants: { tone: 'plain' },
});

export type PillTabProps = TabProps & Omit<VariantProps<typeof pillTabVariants>, 'active'>;

/**
 * A tab in a strip of open things (terminals): a pill, the Segmented look,
 * with an optional indicator and a hover ×. The strip (`Tabs`) owns layout
 * and selection and draws the active tint (`PillTabIndicator`).
 */
export function PillTab({ tone, arrives, className, ...props }: PillTabProps) {
  const active = useTabActive(props);
  return <Tab className={cn(pillTabVariants({ tone, active, arrives }), className)} {...props} />;
}

/** A strip of pill tabs' active tint, sliding from tab to tab
 *  (`TabIndicator`; the strip's first child), in the active tab's tone. */
export function PillTabIndicator({
  active,
  tone,
}: { active: unknown } & VariantProps<typeof pillTabIndicator>) {
  return <TabIndicator active={active} className={pillTabIndicator({ tone })} />;
}
