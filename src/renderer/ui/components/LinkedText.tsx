import type * as React from 'react';
import { Fragment } from 'react';
import { TextLink } from '@renderer/ui/primitives';

/** An https URL, without the sentence's punctuation that may follow it. */
const URL_IN_TEXT = /https:\/\/[^\s'"<>]*[^\s'"<>.,;:!?)]/g;

/** Plain text (an error from main, say) with each https URL in it a `TextLink`. */
export function LinkedText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_IN_TEXT)) {
    parts.push(text.slice(at, m.index), <TextLink href={m[0]}>{m[0]}</TextLink>);
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>{part}</Fragment>
      ))}
    </>
  );
}
