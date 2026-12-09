import { Badge, Tooltip } from '@renderer/ui/primitives';

/** "Draft": what marks a comment that is only here. */
export function DraftBadge() {
  return <Badge size="sm">Draft</Badge>;
}

/** "PR moved": a line comment written on `from`, an older head of the PR, so
 *  its lines may be other code now; posting the review holds it back. */
export function MovedBadge({ from }: { from: string }) {
  return (
    <Tooltip
      content={{
        title: `Written on ${from.slice(0, 7)}`,
        body: 'The PR has changed since, so these lines may be other code now. Posting the review holds it back until you keep it here, edit its lines, or delete it.',
      }}
    >
      <Badge size="sm" tone="warn">
        PR moved
      </Badge>
    </Tooltip>
  );
}
