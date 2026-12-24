import type { IssueLabel } from '@shared/issues';
import { Dot } from '@renderer/ui/components';
import { Badge } from '@renderer/ui/primitives';

/** A label as a neutral badge, led by a dot in the colour its forge gives it:
 *  the name keeps its ink, so it reads whatever that colour is. */
export function LabelBadge({ label }: { label: IssueLabel }) {
  return (
    <Badge size="sm">
      {label.color && <Dot tone="neutral" size="md" color={label.color} ringed />}
      {label.name}
    </Badge>
  );
}
