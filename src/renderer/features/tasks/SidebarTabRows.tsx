import {
  HIDEABLE_TAB_LABELS,
  HIDEABLE_TABS,
  tabChoice,
  withTabChoice,
  type HideableTab,
  type TabChoice,
  type TabChoices,
  type TabLevels,
} from '@shared/sidebarTabs';
import { Select, type SelectOption } from '@renderer/ui/primitives';
import { SettingRow } from '@renderer/ui/blocks';

const CHOICES: SelectOption<TabChoice>[] = [
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' },
];

/** What a tab with no choice of its own shows as, and whose choice that is. */
function inherited(wider: TabLevels, tab: HideableTab): SelectOption<'inherit'> {
  const { value, from } = tabChoice(wider, tab);
  return {
    value: 'inherit',
    label: `${value === 'show' ? 'Shown' : 'Hidden'}, from the ${from}`,
  };
}

/**
 * The task sidebar's tabs a level shows or hides, a row each; Files has none,
 * as it always shows. A level under another passes the ones above it as
 * `inherits`, and can leave a tab to them.
 */
export function SidebarTabRows({
  value,
  inherits,
  narrow = false,
  onChange,
}: {
  value: TabChoices;
  /** The wider levels; without them this is the app's own, where a tab with no choice shows. */
  inherits?: Omit<TabLevels, 'task'>;
  /** In the sidebar's own column, which leaves the pickers less room than a dialog. */
  narrow?: boolean;
  onChange: (next: TabChoices) => void;
}) {
  return (
    <div className="grid">
      {HIDEABLE_TABS.map((tab) => {
        const label = HIDEABLE_TAB_LABELS[tab];
        return (
          <SettingRow
            key={tab}
            label={label}
            control={
              <Select<TabChoice | 'inherit'>
                aria-label={`${label} tab`}
                className={narrow ? 'w-48' : 'w-56'}
                value={value[tab] ?? (inherits ? 'inherit' : 'show')}
                options={
                  inherits
                    ? [inherited({ app: inherits.app, project: inherits.project }, tab), ...CHOICES]
                    : CHOICES
                }
                onValueChange={(pick) =>
                  onChange(withTabChoice(value, tab, pick === 'inherit' ? undefined : pick))
                }
              />
            }
          />
        );
      })}
    </div>
  );
}
