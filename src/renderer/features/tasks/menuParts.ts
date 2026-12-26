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

/** A task menu's: it has a submenu too, of rows of which one holds. */
export interface TaskMenuParts extends MenuParts {
  Sub: ComponentType<{ children?: ReactNode }>;
  SubTrigger: ComponentType<{ children?: ReactNode }>;
  SubContent: ComponentType<{ className?: string; children?: ReactNode }>;
  RadioGroup: ComponentType<{
    value?: string;
    onValueChange?: (value: string) => void;
    children?: ReactNode;
  }>;
  RadioItem: ComponentType<{
    value: string;
    disabled?: boolean;
    detail?: ReactNode;
    children?: ReactNode;
  }>;
}
