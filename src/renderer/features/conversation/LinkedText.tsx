import { Fragment } from 'react';
import { TextLink } from '@renderer/ui/primitives';

/** A web address, without the punctuation of the sentence it ends. */
const ADDRESS = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/;

/** Claude Code's own words, the addresses in them as links. */
export function LinkedText({ text }: { text: string }) {
  // Split by a pattern with one group, every second piece is what it matched.
  return text.split(ADDRESS).map((piece, i) =>
    i % 2 ? (
      <TextLink key={i} href={piece}>
        {piece}
      </TextLink>
    ) : (
      <Fragment key={i}>{piece}</Fragment>
    ),
  );
}
