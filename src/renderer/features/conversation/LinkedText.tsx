import { Fragment, useMemo, type ReactNode } from 'react';
import { os } from '@renderer/lib';
import { Code, TextLink } from '@renderer/ui/primitives';
import { MarkdownLink, type MarkdownParts } from '@renderer/ui/blocks';
import { pathsIn } from '@renderer/features/terminal';
import { FileLink } from './FileLink';
import { placeOf } from './filePlaces';
import { Written } from './Written';

/** A web address, without the punctuation of the sentence it ends. */
const ADDRESS = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/;

/** `text` with the files it names as links. A path that ends a text still being written may go on, so it waits. */
function withFiles(text: string, isGrowing: boolean): ReactNode[] {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { startIndex, endIndex, text: written, ...place } of pathsIn(text, os === 'win32')) {
    if (isGrowing && endIndex === text.length) break;
    parts.push(
      text.slice(at, startIndex),
      <FileLink key={startIndex} {...place}>
        {written}
      </FileLink>,
    );
    at = endIndex;
  }
  // Its place in the list is its own while nothing is found before it, so the words go on in it.
  return [...parts, <Written key="end" text={text.slice(at)} isGrowing={isGrowing} />];
}

/** Text as it was written, the web addresses and the files in it as links. */
export function LinkedText({ text, isGrowing = false }: { text: string; isGrowing?: boolean }) {
  return useMemo(() => {
    // Split by a pattern with one group, every second piece is what it matched.
    const pieces = text.split(ADDRESS);
    return pieces.map((piece, i) =>
      i % 2 ? (
        <TextLink key={i} href={piece}>
          {piece}
        </TextLink>
      ) : (
        <Fragment key={i}>{withFiles(piece, isGrowing && i === pieces.length - 1)}</Fragment>
      ),
    );
  }, [text, isGrowing]);
}

/** Inline code, a path in it as a link to its file. */
export function LinkedCode({ text }: { text: string }) {
  const place = placeOf(text);
  if (!place) {
    return (
      <Code>
        <LinkedText text={text} />
      </Code>
    );
  }
  return (
    <FileLink {...place}>
      <Code>{text}</Code>
    </FileLink>
  );
}

function decoded(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function LinkedLink({ href, children }: { href: string; children: ReactNode }) {
  const place = placeOf(decoded(href));
  if (!place) return <MarkdownLink href={href}>{children}</MarkdownLink>;
  return <FileLink {...place}>{children}</FileLink>;
}

/** Markdown with the files it names as links. */
export const LINKED: MarkdownParts = { Text: LinkedText, Code: LinkedCode, Link: LinkedLink };
