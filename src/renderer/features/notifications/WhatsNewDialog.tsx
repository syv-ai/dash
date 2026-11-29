import { Button, TextLink, useModalClose } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@renderer/ui/blocks';
import { Markdown } from '@renderer/ui/components';
import { normalizeVersion, releaseUrl, type ReleaseNote } from './releaseNotes';
import { closeWhatsNew, useWhatsNew } from './whatsNew';

/** The What's-new dialog, while `useWhatsNew` shows it. */
export function WhatsNewHost() {
  const shown = useWhatsNew((s) => s.shown);
  if (!shown) return null;
  return (
    <Dialog size="lg" onClose={closeWhatsNew}>
      <WhatsNewContent version={normalizeVersion(shown.version)} notes={shown.notes} />
    </Dialog>
  );
}

/** The notes, newest version first, each under its version unless the only
 *  one is the title's. */
function WhatsNewContent({ version, notes }: { version: string; notes: ReleaseNote[] }) {
  const close = useModalClose();
  const labelled = notes.length > 1 || notes[0]?.version !== version;
  return (
    <>
      <DialogHeader title={`What’s new in Dash ${version}`} />
      <DialogBody>
        {notes.length === 0 && <p className="type-caption">No notes for this version.</p>}
        {notes.map((note) => (
          <section key={note.version} className="grid gap-2">
            {labelled && <h3 className="type-heading tabular-nums">{note.version}</h3>}
            <Markdown text={note.text} />
          </section>
        ))}
      </DialogBody>
      <DialogFooter start={<TextLink href={releaseUrl(version)}>Release on GitHub</TextLink>}>
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
      </DialogFooter>
    </>
  );
}
