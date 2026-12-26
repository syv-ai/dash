import type { ComponentType, ReactNode } from 'react';

/** The item and separator of the menu the items render in: a dropdown (the
 *  default) or a right-click ContextMenu. Both are Radix menus with one API. */
export interface MenuParts {
  Item: ComponentType<{
    onSelect?: (e: Event) => void;
    disabled?: boolean;
    variant?: 'default' | 'destructive';
    children?: ReactNode;
  }>;
  Separator: ComponentType;
}
