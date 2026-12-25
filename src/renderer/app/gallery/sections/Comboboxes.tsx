import * as React from 'react';
import { Button, Form } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader, Field } from '@renderer/ui/blocks';
import { Combobox } from '@renderer/ui/components';
import { Section, Line } from '../GalleryParts';

interface GalleryIssue {
  number: number;
  title: string;
}

const ISSUES: GalleryIssue[] = [
  { number: 412, title: 'Primitives on Radix' },
  { number: 398, title: 'Shell starts slowly' },
  { number: 377, title: 'Dark theme contrast' },
  { number: 351, title: 'Terminal loses its selection' },
  { number: 340, title: 'Theme the scrollbars' },
];

/** The issues whose number or title holds `query`, after a short wait, as a forge answers. */
const searchIssues = (query: string) =>
  new Promise<GalleryIssue[]>((resolve) =>
    setTimeout(() => {
      const q = query.trim().toLowerCase();
      resolve(ISSUES.filter((i) => `#${i.number} ${i.title}`.toLowerCase().includes(q)));
    }, 300),
  );

const failSearch = () =>
  new Promise<GalleryIssue[]>((_, reject) =>
    setTimeout(() => reject(new Error('Azure DevOps answered 401: sign in again.')), 300),
  );

function IssuePicker({
  search,
  placeholder,
  label = 'Issues',
  initial = [],
}: {
  search: (query: string) => Promise<GalleryIssue[]>;
  placeholder: string;
  label?: string;
  initial?: GalleryIssue[];
}) {
  const [selected, setSelected] = React.useState(initial);
  return (
    <Combobox<GalleryIssue>
      search={search}
      onError={() => {}}
      value={selected}
      onValueChange={setSelected}
      getKey={(i) => i.number}
      getLabel={(i) => `#${i.number}`}
      renderItem={(i) => (
        <span className="flex items-center gap-1.5">
          <span className="type-caption tabular-nums">#{i.number}</span>
          <span className="type-body truncate">{i.title}</span>
        </span>
      )}
      placeholder={placeholder}
      label={label}
    />
  );
}

/** The issue picker: a search over a fixed list, one that fails, and one in a
 *  dialog's form (as in New task) that counts its submits. The smoke run's
 *  checks (scripts/smoke/combobox.mjs) find each by its placeholder. */
export function Comboboxes() {
  const [open, setOpen] = React.useState(false);
  const [submits, setSubmits] = React.useState(0);
  return (
    <Section title="Combobox">
      <IssuePicker
        search={searchIssues}
        placeholder="Search issues…"
        initial={ISSUES.slice(0, 1)}
      />
      <IssuePicker search={failSearch} placeholder="Search work items…" label="Work items" />
      <Line>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open picker dialog
        </Button>
      </Line>
      {open && (
        <Dialog size="md" onClose={() => setOpen(false)}>
          <Form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmits((n) => n + 1);
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <DialogHeader title="Picker in a dialog" />
            <DialogBody>
              <Field group label="Issues" trailing="optional">
                <IssuePicker search={searchIssues} placeholder="Search dialog issues…" />
              </Field>
            </DialogBody>
            <DialogFooter>
              <span className="type-caption tabular-nums" data-submits={submits}>
                Submitted {submits}×
              </span>
              <Button type="submit">Create</Button>
            </DialogFooter>
          </Form>
        </Dialog>
      )}
    </Section>
  );
}
