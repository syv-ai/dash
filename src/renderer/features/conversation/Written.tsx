import { useState } from 'react';

/** Pieces that may still be fading in: more come in the time one takes only where text is written faster than it can be read. */
const FADING = 16;

/**
 * The end of a text that is being written: each piece added fades in where it
 * stands. Only their opacity moves, so a piece costs no layout but its own, and
 * a text that was whole from the start is plain text.
 */
export function Written({ text, isGrowing }: { text: string; isGrowing: boolean }) {
  // Where each piece ends. A text that got shorter had its end read as something else.
  const [ends, setEnds] = useState(() => (isGrowing ? [0, text.length] : [text.length]));
  const last = ends.at(-1)!;
  if (text.length > last) setEnds([...ends, text.length].slice(-FADING));
  else if (text.length < last) setEnds([text.length]);
  return (
    <>
      {text.slice(0, ends[0])}
      {ends.slice(1).map((end, i) => (
        <span key={end} className="animate-fade-in">
          {text.slice(ends[i], end)}
        </span>
      ))}
    </>
  );
}
