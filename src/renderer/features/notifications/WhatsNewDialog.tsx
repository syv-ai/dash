import type { CSSProperties } from 'react';
import { cn } from '@renderer/lib';
import {
  Button,
  DialogDescription,
  DialogTitle,
  TextLink,
  useModalClose,
} from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogClose, DialogFooter, DialogHeader } from '@renderer/ui/blocks';
import { Markdown } from '@renderer/ui/components';
import { normalizeVersion, releaseUrl, type ReleaseNote, type ReleaseStep } from './releaseNotes';
import { closeWhatsNew, useWhatsNew } from './whatsNew';
import { WhatsNewScene } from './whatsNewScenes/WhatsNewScene';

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

/** Blocks past this place rise with it, so twelve steps take no longer than six. */
const LAST_PLACE = 9;
/** `animate-reveal`'s stagger: the block's place in the dialog. */
const place = (i: number) => Math.min(i, LAST_PLACE);

/**
 * One screen: the newest note under its scene, headline (the dialog's title)
 * and summary (its description), then its steps; each earlier version under
 * a rule, without a scene. The card takes the focus on open (Modal), so a
 * stray Enter at launch closes nothing.
 */
function WhatsNewContent({ version, notes }: { version: string; notes: ReleaseNote[] }) {
  const close = useModalClose();
  const [latest, ...earlier] = notes;
  if (!latest) {
    return (
      <>
        <DialogHeader title={`What’s new in Dash ${version}`} />
        <DialogBody>
          <p className="type-caption">No notes for this version.</p>
        </DialogBody>
      </>
    );
  }
  return (
    <>
      <div className="scrollbar-thin-hover @container min-h-0 flex-1 overflow-y-auto pb-5">
        <div className="relative border-b border-line bg-dialog-well">
          <WhatsNewScene scene={latest.scene} version={latest.version} />
          <div className="absolute top-3 right-3">
            <DialogClose />
          </div>
        </div>
        <div className="grid gap-1 px-5 pt-4">
          <p
            className="type-caption animate-reveal tabular-nums"
            style={{ '--i': place(0) } as CSSProperties}
          >
            What’s new in Dash {latest.version}
          </p>
          <DialogTitle asChild>
            <h2 className="type-title animate-reveal" style={{ '--i': place(1) } as CSSProperties}>
              {latest.headline}
            </h2>
          </DialogTitle>
          <DialogDescription asChild>
            <div
              className="type-body animate-reveal mt-0.5"
              style={{ '--i': place(2) } as CSSProperties}
            >
              <Markdown text={latest.summary} />
            </div>
          </DialogDescription>
        </div>
        <section className="grid gap-2.5 px-5 pt-5">
          <div
            className="flex items-baseline gap-2 animate-reveal"
            style={{ '--i': place(3) } as CSSProperties}
          >
            <h3 className="type-heading">What you do now</h3>
            {latest.steps.length > 0 && (
              <span className="type-caption ml-auto tabular-nums">
                {latest.steps.length === 1 ? '1 step' : `${latest.steps.length} steps`}, each only
                if you use it
              </span>
            )}
          </div>
          <Steps steps={latest.steps} from={4} />
        </section>
        {earlier.map((note) => (
          <EarlierRelease key={note.version} note={note} />
        ))}
      </div>
      <DialogFooter
        divided
        start={<TextLink href={releaseUrl(latest.version)}>Full release notes on GitHub</TextLink>}
      >
        <Button onClick={close}>Got it</Button>
      </DialogFooter>
    </>
  );
}

/** A version the dialog also covers, below the newest: no scene, no reveal. */
function EarlierRelease({ note }: { note: ReleaseNote }) {
  return (
    <section
      aria-label={`Dash ${note.version}`}
      className="mx-5 mt-5 grid gap-2.5 border-t border-line pt-4"
    >
      <div className="flex items-baseline gap-2">
        <h3 className="type-heading">
          <span className="tabular-nums">{note.version}</span> · {note.headline}
        </h3>
        <span className="type-caption ml-auto">
          <TextLink href={releaseUrl(note.version)}>Release notes</TextLink>
        </span>
      </div>
      <div className="type-body">
        <Markdown text={note.summary} />
      </div>
      <Steps steps={note.steps} />
    </section>
  );
}

/** A note's steps keyed by area; rising in from place `from` when given. Under
 *  a narrow card the area stacks over its text. */
function Steps({ steps, from }: { steps: ReleaseStep[]; from?: number }) {
  const rises = from !== undefined;
  const at = (i: number) => place((from ?? 0) + i);
  if (steps.length === 0) {
    return (
      <p
        className={cn('type-body', rises && 'animate-reveal')}
        style={{ '--i': at(0) } as CSSProperties}
      >
        Nothing to do this time.
      </p>
    );
  }
  return (
    <ul className="grid gap-2.5">
      {steps.map((step, i) => (
        <li
          key={i}
          className={cn(
            'grid grid-cols-1 gap-0.5 @md:grid-cols-detail @md:gap-3',
            rises && 'animate-reveal',
          )}
          style={{ '--i': at(i) } as CSSProperties}
        >
          <span className="type-subheading pt-px">{step.area}</span>
          <div className="type-body">
            <Markdown text={step.text} />
          </div>
        </li>
      ))}
    </ul>
  );
}
