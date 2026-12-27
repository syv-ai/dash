import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Panel } from '@shared/conversation/panel';
import { StatusDot } from '@renderer/ui/components';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@renderer/ui/primitives';

/** What a panel asks, or is about: its icon, or a dot where it waits for the person, and who asks. */
export function PanelHead({
  panel: { over, from },
  icon: Icon,
  isAsking,
  title,
  description,
}: {
  panel: Panel;
  icon?: LucideIcon;
  isAsking: boolean;
  title: string;
  description?: ReactNode;
}) {
  return (
    <Item>
      {(Icon || isAsking) && (
        <ItemMedia>
          {Icon ? (
            <Icon size={14} strokeWidth={1.8} aria-hidden className="text-state-needs" />
          ) : (
            <StatusDot state="needs" />
          )}
        </ItemMedia>
      )}
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>
        {description && <ItemDescription>{description}</ItemDescription>}
        {over?.detail && <ItemDescription>{over.detail}</ItemDescription>}
      </ItemContent>
      {(over || from) && (
        <ItemActions>
          {over && <span className="type-caption">{over.title}</span>}
          {from && <span className="type-caption">from {from}</span>}
        </ItemActions>
      )}
    </Item>
  );
}
