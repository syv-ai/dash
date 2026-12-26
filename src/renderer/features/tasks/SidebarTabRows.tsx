import {
  HIDEABLE_TABS,
  tabChoice,
  tabLabel,
  type HideableTab,
  type TabChoice,
  type TabChoices,
  type TabLevels,
} from '@shared/sidebarTabs';
import { LEVEL_NAMES } from '@shared/settingLevels';
import { useSettings } from '@renderer/state/settings';
import { Select, type SelectOption } from '@renderer/ui/primitives';

const CHOICES: SelectOption<TabChoice>[] = [
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' },
];

/** What a tab with no choice of its own shows as, and whose choice that is. */
function inherited(wider: TabLevels, tab: HideableTab): SelectOption<'inherit'> {
  const { value, from } = tabChoice(wider, tab);
  return {
    value: 'inherit',
    label: `${value === 'show' ? 'Shown' : 'Hidden'}, from the ${LEVEL_NAMES[from]}`,
  };
}

/**
 * The task sidebar's tabs a level shows or hides, a row each; Files has none,
 * as it always shows. A level under another passes the ones above it as
 * `inherits`, and can leave a tab to them. The names stay whole as the column
 * narrows: the pickers give way, then go under them.
 */
export function SidebarTabRows({
  value,
  inherits,
  onPick,
}: {
  value: TabChoices;
  /** The wider levels; without them this is the app's own, where a tab with no choice shows. */
  inherits?: Omit<TabLevels, 'task'>;
  /** A tab's new choice; undefined leaves it to the wider levels. */
  onPick: (tab: HideableTab, choice: TabChoice | undefined) => void;
}) {
  const contextTab = useSettings((s) => s.contextTab);
  return (
    <div className="@container/tabs">
      <div className="grid grid-cols-names items-center gap-x-4 gap-y-2 py-1 @max-[15rem]/tabs:grid-cols-1">
        {HIDEABLE_TABS.map((tab) => {
          const label = tabLabel(tab, contextTab);
          return (
            <div
              key={tab}
              className="contents @max-[15rem]/tabs:grid @max-[15rem]/tabs:grid-cols-1 @max-[15rem]/tabs:gap-1"
            >
              <span className="type-body">{label}</span>
              <Select<TabChoice | 'inherit'>
                aria-label={`${label} tab`}
                className="max-w-56 justify-self-end @max-[15rem]/tabs:max-w-none"
                value={value[tab] ?? (inherits ? 'inherit' : 'show')}
                options={
                  inherits
                    ? [inherited({ app: inherits.app, project: inherits.project }, tab), ...CHOICES]
                    : CHOICES
                }
                onValueChange={(pick) => onPick(tab, pick === 'inherit' ? undefined : pick)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
