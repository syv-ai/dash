import { cn, type FixPage } from '@renderer/lib';
import { ErrorText } from '@renderer/ui/primitives';
import { ProblemText } from '@renderer/ui/components';

/** A search that failed: what it searched, in the words "Could not search …" ends with, and why. */
export interface SearchFailure {
  what: string;
  message: string;
  link?: FixPage;
}

/**
 * The line a search's list ends with: why the search failed (what is listed
 * is then only what was found without it), else `empty`. A failed search
 * never reads as no matches.
 */
export function SearchNote({
  failed,
  empty,
  className,
}: {
  failed: SearchFailure | null;
  /** What to say of a search that didn't fail (nothing matched); false for nothing to say. */
  empty: string | false;
  /** Layout only. */
  className?: string;
}) {
  if (failed) {
    const { what, ...problem } = failed;
    return (
      <div className={cn('type-caption px-3 py-2', className)}>
        <ErrorText>
          Could not search {what}: <ProblemText {...problem} />
        </ErrorText>
      </div>
    );
  }
  if (empty === false) return null;
  return <p className={cn('type-caption px-3 py-2', className)}>{empty}</p>;
}
