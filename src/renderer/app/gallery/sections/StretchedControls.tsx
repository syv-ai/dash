import * as React from 'react';
import { Archive, Bot } from 'lucide-react';
import type { RelevantPr } from '@shared/pr';
import { IconButton, ListRow } from '@renderer/ui/components';
import { useRovingList } from '@renderer/ui/hooks';
import { PrCard } from '@renderer/features/review/views';
import { Section } from '../GalleryParts';

const CARD_PR: RelevantPr = {
  number: 42,
  title: 'Make every hand-made control a real one',
  url: 'https://github.com/syv-ai/dash/pull/42',
  state: 'open',
  author: 'alice',
  headRefName: 'fix/controls',
  baseRefName: 'main',
  provider: 'github',
  fromFork: false,
  draft: false,
  updatedAt: null,
  additions: 120,
  deletions: 40,
  threads: null,
  ci: null,
  viewer: null,
  issues: null,
  verdict: 'pending',
  headUrl: null,
  commits: 3,
  headSha: null,
};

const CARD_NODES = [{ key: 'pr', depth: 0, focusable: true }];

/** A PR card, which acts through its stretched title, and a row that acts
 *  through its label button beside its own (a review note's), each counting
 *  its presses (data-pressed). The card is a list of one, as in the PRs
 *  view: Space shows its description (data-described), Enter reviews it.
 *  The smoke run's checks (scripts/smoke/controls.mjs) drive them. */
export function StretchedControls() {
  const [reviews, setReviews] = React.useState(0);
  const [opens, setOpens] = React.useState(0);
  const [described, setDescribed] = React.useState(false);
  const review = () => setReviews((n) => n + 1);
  const list = useRovingList({
    nodes: CARD_NODES,
    selectedIndex: -1,
    onShow: () => setDescribed((d) => !d),
    onOpen: review,
  });
  return (
    <Section title="Stretched controls">
      <div className="grid w-96 gap-3">
        <div
          ref={list.listRef}
          onKeyDown={list.onKeyDown}
          data-gallery="pr-card"
          data-pressed={reviews}
          data-described={described}
        >
          <PrCard
            pr={CARD_PR}
            details={null}
            error={null}
            remote={null}
            row={list.rowProps('pr')}
            description="What the PR does."
            described={described}
            onReview={review}
          />
        </div>
        <div data-gallery="note-row" data-pressed={opens}>
          <ListRow
            size="sm"
            leading={<Bot size={14} strokeWidth={1.8} />}
            description="src/app.ts · line 3"
            trailing={
              <IconButton size="sm" title="Delete">
                <Archive size={14} strokeWidth={1.8} />
              </IconButton>
            }
            labelButton={{ onClick: () => setOpens((n) => n + 1) }}
          >
            Check the error path here
          </ListRow>
        </div>
      </div>
    </Section>
  );
}
