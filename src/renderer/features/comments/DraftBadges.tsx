import { Badge } from '@renderer/ui/primitives';

/** "Draft": what marks a comment that is only here. */
export function DraftBadge() {
  return <Badge size="sm">Draft</Badge>;
}

/** "PR moved": a line comment written on `from`, an older head of the PR, so
 *  its lines may be other code now; posting the review holds it back. */
export function MovedBadge({ from }: { from: string }) {
  return (
    <Badge
      size="sm"
      tone="warn"
      title={`Written on ${from.slice(0, 7)}; the PR has changed since, so these lines may be other code now. Posting the review holds it back until you keep it here, edit its lines, or delete it.`}
    >
      PR moved
    </Badge>
  );
}
