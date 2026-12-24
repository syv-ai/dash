import { ChevronDown } from 'lucide-react';
import type { IssueFilter, IssueFilterOptions, PersonFilter } from '@shared/issues';
import { errorText } from '@renderer/lib';
import { useResource, type ShownState } from '@renderer/platform';
import {
  BadgeButton,
  Button,
  Collapsible,
  CollapsibleContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  ErrorText,
} from '@renderer/ui/primitives';
import { Dot, PickList, TruncatedText } from '@renderer/ui/components';
import { filterCount, personChoice, personOf, setIssueFilter } from './issueFilters';
import type { IssueKind } from './issueRows';
import { issueFilterOptions } from './issueStore';

const STATES: Record<IssueFilter['state'], string> = { open: 'Open', closed: 'Closed', all: 'All' };

/** `null` as a menu's value: no work item type is named so, as a name isn't empty. */
const ANY_KIND = '';

/**
 * The project's filter, a chip per part, folding under the view's top row. A
 * chip off its default says what it is set to. What there is to pick is read
 * once the row first unfolds. Azure DevOps lists no people, so its people
 * chips offer only what a query can say without a name.
 */
export function IssueFilterRow({
  projectId,
  kind,
  filter,
  open,
  onClear,
}: {
  projectId: string;
  kind: IssueKind;
  filter: IssueFilter;
  open: boolean;
  onClear: () => void;
}) {
  const read = useResource(issueFilterOptions, open ? projectId : null);
  const set = (change: Partial<IssueFilter>) => setIssueFilter(projectId, { ...filter, ...change });
  const ado = kind === 'workItems';
  const people = ado ? null : read;
  return (
    <Collapsible open={open}>
      <CollapsibleContent>
        <div role="group" aria-label="Filters" className="flex flex-wrap gap-1 px-2.5 pt-2 pb-1">
          <MenuFilter
            name="State"
            text={STATES[filter.state]}
            set={filter.state !== 'open'}
            value={filter.state}
            choices={Object.entries(STATES).map(([value, label]) => ({ value, label }))}
            onPick={(state) => set({ state: state as IssueFilter['state'] })}
          />
          <PersonFilterChip
            name="Assigned to"
            person={filter.assignee}
            fixed={['anyone', 'me', 'none']}
            people={people}
            onPick={(assignee) => set({ assignee })}
          />
          <PersonFilterChip
            name="Author"
            person={filter.author}
            fixed={['anyone', 'me']}
            people={people}
            onPick={(author) => set({ author })}
          />
          <LabelFilter
            word={ado ? 'Tag' : 'Label'}
            picked={filter.labels}
            read={read}
            onPick={(labels) => set({ labels })}
          />
          {ado && (
            <MenuFilter
              name="Type"
              text={filter.kind ?? 'Type'}
              set={filter.kind !== null}
              value={filter.kind ?? ANY_KIND}
              choices={[
                { value: ANY_KIND, label: 'Any type' },
                ...withPicked(read.data?.kinds ?? [], filter.kind ? [filter.kind] : []).map(
                  (type) => ({ value: type, label: type }),
                ),
              ]}
              error={progress(read, 'kinds').error}
              onPick={(type) => set({ kind: type === ANY_KIND ? null : type })}
            />
          )}
          {filterCount(filter) > 0 && (
            <span className="type-caption flex items-center px-1">
              <Button variant="link" onClick={onClear}>
                Clear filters
              </Button>
            </span>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** `options` and what is picked beside them: one the forge no longer lists, or
 *  that isn't read yet, still shows, so it can be unpicked. */
function withPicked(options: readonly string[], picked: readonly string[]): string[] {
  return [...picked.filter((name) => !options.includes(name)), ...options];
}

/** A chip's words, cut short where a name is long, and its chevron. */
function ChipText({ text }: { text: string }) {
  return (
    <>
      <span className="max-w-40 min-w-0">
        <TruncatedText text={text} />
      </span>
      <ChevronDown size={12} strokeWidth={1.8} className="text-icon" />
    </>
  );
}

/** A filter on its default is an outline; one that narrows the list is filled. */
const chipTone = (set: boolean) => (set ? 'neutral' : 'outline');

/** One of a few choices, from a menu. */
function MenuFilter({
  name,
  text,
  set,
  value,
  choices,
  error,
  onPick,
}: {
  name: string;
  text: string;
  set: boolean;
  value: string;
  choices: { value: string; label: string }[];
  /** Why the rest of them couldn't be read. */
  error?: string;
  onPick: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <BadgeButton
          tone={chipTone(set)}
          aria-label={`${name}: ${choices.find((choice) => choice.value === value)?.label}`}
        >
          <ChipText text={text} />
        </BadgeButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-60">
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice.value} value={choice.value}>
              <span className="truncate">{choice.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {error && (
          <div className="type-caption px-3 py-2">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type OptionsRead = Pick<ShownState<IssueFilterOptions>, 'data' | 'status' | 'error'>;

/** How far the options, and `part` of them, are read, as a `PickList` says it. */
const progress = (
  { data, status, error }: OptionsRead,
  part?: keyof NonNullable<IssueFilterOptions['failed']>,
) => ({
  loading: !data && status !== 'error',
  error: data ? part && data.failed?.[part] : status === 'error' ? errorText(error) : undefined,
});

/** Who, among `fixed` and the people the forge lists (`people`, null where it lists none). */
function PersonFilterChip({
  name,
  person,
  fixed,
  people,
  onPick,
}: {
  name: string;
  person: PersonFilter;
  fixed: PersonFilter[];
  people: OptionsRead | null;
  onPick: (person: PersonFilter) => void;
}) {
  const { value, label } = personChoice(person);
  const set = person !== 'anyone';
  const text = set ? `${name}: ${label}` : name;
  const choices = fixed.map(personChoice);
  if (!people) {
    return (
      <MenuFilter
        name={name}
        text={text}
        set={set}
        value={value}
        choices={choices}
        onPick={(picked) => onPick(personOf(picked))}
      />
    );
  }
  const named = withPicked(
    people.data?.people ?? [],
    typeof person === 'string' ? [] : [person.name],
  );
  return (
    <PickList
      label={name}
      placeholder="Search people"
      options={[...choices, ...named.map((login) => personChoice({ name: login }))]}
      {...progress(people)}
      value={[value]}
      onValueChange={([picked]) => onPick(personOf(picked!))}
    >
      <BadgeButton tone={chipTone(set)} aria-label={`${name}: ${label}`}>
        <ChipText text={text} />
      </BadgeButton>
    </PickList>
  );
}

/** The labels, or tags, an item has all of. */
function LabelFilter({
  word,
  picked,
  read,
  onPick,
}: {
  word: string;
  picked: string[];
  read: OptionsRead;
  onPick: (labels: string[]) => void;
}) {
  const colors = new Map(read.data?.labels.map((label) => [label.name, label.color]));
  const options = withPicked([...colors.keys()], picked).map((name) => ({
    value: name,
    label: name,
    color: colors.get(name),
  }));
  const text =
    picked.length > 1 ? `${word}s: ${picked.length}` : picked[0] ? `${word}: ${picked[0]}` : word;
  return (
    <PickList
      label={`${word}s`}
      placeholder={`Search ${word.toLowerCase()}s`}
      options={options}
      {...progress(read, 'labels')}
      multiple
      value={picked}
      onValueChange={onPick}
      renderOption={({ label, color }) => (
        <>
          {color && <Dot tone="neutral" size="md" color={color} ringed />}
          <span className="truncate">{label}</span>
        </>
      )}
    >
      <BadgeButton tone={chipTone(picked.length > 0)}>
        <ChipText text={text} />
      </BadgeButton>
    </PickList>
  );
}
