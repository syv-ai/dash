import type { LinkedItem } from '@shared/types';
import { linkedItemUrl } from '@shared/urls';
import { TextLink, Tooltip } from '@renderer/ui/primitives';

/** A task's linked issues / work items as `#id` links; past `max`, a quiet "+N". */
export function LinkedItemLinks({
  items,
  gitRemote,
  max = 2,
}: {
  items: LinkedItem[];
  gitRemote: string | null;
  max?: number;
}) {
  const overflow = items.length - max;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 tabular-nums">
      {items.slice(0, max).map((item) => {
        const url = linkedItemUrl(item, gitRemote);
        const id = `#${item.id}`;
        const link = url ? <TextLink href={url}>{id}</TextLink> : <span>{id}</span>;
        const key = `${item.provider}-${item.id}`;
        return item.title ? (
          <Tooltip key={key} content={item.title}>
            <span>{link}</span>
          </Tooltip>
        ) : (
          <span key={key}>{link}</span>
        );
      })}
      {overflow > 0 && <span className="text-ink-3">+{overflow}</span>}
    </span>
  );
}
