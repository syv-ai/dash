import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  addScheme,
  forgetFileType,
  forgetScheme,
  removeScheme,
  validateUserScheme,
  type LinkSettings,
} from '@shared/links';
import { useSettings } from '@renderer/state/settings';
import { Button, Input } from '@renderer/ui/primitives';
import { Field, FormSection, NoteLine } from '@renderer/ui/blocks';
import { IconButton, ListRow } from '@renderer/ui/components';

type Refusal = Extract<ReturnType<typeof validateUserScheme>, { ok: false }>['why'];

/** Why a typed link type can't be added. */
const REFUSALS: Record<Refusal, string> = {
  invalid: 'Type the part before the colon: a letter, then letters, digits, +, - or .',
  denied: 'Dash never opens these links: they can run code or reach the system.',
  web: 'Dash already opens web and mail links.',
  builtin: 'Dash already asks about these links.',
  duplicate: 'It is in your list already.',
};

/** In the words of the checkbox it points at. */
const EMPTY = `Nothing yet. Tick "Don't ask again" when Dash asks.`;

/** Settings › Links: the link types the person added, and what opens without asking (D167). */
export function LinksTab() {
  const links = useSettings((s) => s.links);
  const setLinks = useSettings((s) => s.setLinks);
  return (
    <>
      <FormSection
        title="Your link types"
        hint="Links to other apps that Dash opens after asking you, naming the app."
      >
        {links.schemes.map((scheme) => (
          <RemovableRow
            key={scheme}
            label={`${scheme}:`}
            removeTitle={`Remove ${scheme}:`}
            onRemove={() => setLinks((l) => removeScheme(l, scheme))}
          />
        ))}
        <AddLinkType links={links} onAdd={(scheme) => setLinks((l) => addScheme(l, scheme))} />
      </FormSection>

      <FormSection title="Opens without asking">
        {links.alwaysOpenSchemes.length + links.alwaysOpenFileTypes.length === 0 ? (
          <p className="type-caption">{EMPTY}</p>
        ) : (
          <>
            {links.alwaysOpenSchemes.map((scheme) => (
              <RemovableRow
                key={`scheme:${scheme}`}
                label={`${scheme}: links`}
                removeTitle={`Ask again about ${scheme}: links`}
                onRemove={() => setLinks((l) => forgetScheme(l, scheme))}
              />
            ))}
            {links.alwaysOpenFileTypes.map((ext) => (
              <RemovableRow
                key={`file:${ext}`}
                label={`.${ext} files`}
                removeTitle={`Ask again about .${ext} files`}
                onRemove={() => setLinks((l) => forgetFileType(l, ext))}
              />
            ))}
          </>
        )}
      </FormSection>

      <p className="type-caption">
        Dash also asks before it opens links to VS Code, VSCodium, Cursor, Windsurf, Zed, JetBrains
        IDEs, Sublime Text, TextMate, Slack, Teams, Zoom, Figma, Linear, Notion, Obsidian and GitHub
        Desktop. Script, network-share and Windows system links never open, and can&rsquo;t be
        added.
      </p>
    </>
  );
}

function RemovableRow({
  label,
  removeTitle,
  onRemove,
}: {
  label: string;
  removeTitle: string;
  onRemove: () => void;
}) {
  return (
    <ListRow
      as="div"
      size="sm"
      trailing={
        <IconButton size="sm" title={removeTitle} onClick={onRemove}>
          <X size={14} strokeWidth={1.8} />
        </IconButton>
      }
    >
      {label}
    </ListRow>
  );
}

/** A field to add a link type, saying under it why one can't be added. */
function AddLinkType({ links, onAdd }: { links: LinkSettings; onAdd: (scheme: string) => void }) {
  const [draft, setDraft] = useState('');
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const add = () => {
    const result = validateUserScheme(draft, links);
    if (!result.ok) {
      setRefusal(result.why);
      return;
    }
    onAdd(result.scheme);
    setDraft('');
  };
  return (
    <Field
      group
      label="Add a link type"
      note={refusal && <NoteLine tone="fail">{REFUSALS[refusal]}</NoteLine>}
    >
      <div className="flex items-center gap-1.5">
        <Input
          aria-label="Link type"
          aria-invalid={refusal !== null}
          placeholder="acme"
          className="w-56"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setRefusal(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
        <Button size="sm" variant="secondary" disabled={draft.trim() === ''} onClick={add}>
          Add
        </Button>
      </div>
    </Field>
  );
}
