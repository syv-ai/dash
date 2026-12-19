import * as React from 'react';
import { Button, Modal } from '@renderer/ui/primitives';
import { CommentInputBar } from '@renderer/features/comments/views';
import { noop, Section, Line } from '../GalleryParts';

/** The reply composer's @mentions inside a modal, as in a PR review, counting
 *  its cancels (data-cancels): Esc on an open list closes only the list. The
 *  smoke run's checks (scripts/smoke/suggestions.mjs) drive it. */
export function Mentions() {
  const [open, setOpen] = React.useState(false);
  const [cancels, setCancels] = React.useState(0);
  return (
    <Section title="SuggestionMenu">
      <Line>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open reply dialog
        </Button>
        <span className="type-caption tabular-nums" data-cancels={cancels}>
          Cancelled {cancels}×
        </span>
      </Line>
      {open && (
        <Modal onClose={() => setOpen(false)} size="w-120" aria-label="Reply with mentions">
          <div className="grid gap-2 p-4">
            <CommentInputBar
              lineRange={null}
              initialText=""
              placeholder="Reply…"
              submitLabel="Reply"
              onSubmit={noop}
              onCancel={() => setCancels((n) => n + 1)}
              mentions={['alice', 'alfred', 'bob']}
            />
          </div>
        </Modal>
      )}
    </Section>
  );
}
