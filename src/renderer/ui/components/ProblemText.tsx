import { isFixPage, type FixPage } from '@renderer/lib';
import { TextLink } from '@renderer/ui/primitives';

/**
 * What went wrong, as plain text (a URL in it stays text: the server or git
 * wrote it), then Dash's own page for the fix, when main named one, as a link.
 */
export function ProblemText({ message, link }: { message: string; link?: FixPage }) {
  return (
    <>
      {message}
      {isFixPage(link) && (
        <>
          {' '}
          <TextLink href={link}>{link}</TextLink>
        </>
      )}
    </>
  );
}
