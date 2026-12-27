import { cva } from 'class-variance-authority';
import { cn } from '@renderer/lib';

/**
 * Class fragments shared across the primitives, so the families that must look
 * alike (every menu, every focusable control) are styled in one place.
 */

/** Keyboard focus: a 2px outline in the `focus-ring` role, offset 1. */
export const focusRing =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring';

/** `focusRing` drawn inside the control's edge, for a control whose strip
 *  clips or scrolls (a tab), where an outset ring is cut off. Joined with
 *  `cn` after `focusRing`. */
export const focusRingInset = 'focus-visible:-outline-offset-2';

/** A row's keyboard focus, in place of `focusRing`: a wash of the focus
 *  role over its fill (`row-focus` in index.css). Every row a list's arrows
 *  move through takes it (`TreeRow`, `ListRow`, `DisclosureButton`; a
 *  `stretch-host` has it built in). Joined with `cn` after a `focusRing`
 *  (a `Button`'s), it drops the ring. */
export const rowFocus = 'row-focus outline-none focus-visible:outline-none';

/** A link's look without its colour: `TextLink`'s ink sites (`InkLinkSite`). */
export const linkBase = cn(
  'cursor-pointer rounded-sm underline-offset-2 transition-colors hover:underline',
  focusRing,
);

/**
 * The one link look: the `link` colour, no underline until
 * hovered; it inherits size, weight and wrapping. `TextLink` and `Button`'s
 * `link` take it, Markdown's links too; the only other look is `InkLinkSite`'s.
 */
export const linkClass = cn(linkBase, 'text-link');

/** A toggle that is on, or the current item in a rail: the select tint and
 *  ink, held on hover (`IconButton`'s and `RailItem`'s `pressed`). */
export const pressedTint = 'bg-select text-ink hover:bg-select';

/** Meta text inside a `ListRow` that recedes while the row is at rest and
 *  comes back to its ink on hover, selection or keyboard focus (a task's
 *  project line). ink-3 is the faintest ink, so this quiets it further. */
export const quietAtRest =
  'opacity-70 transition-opacity group-hover/row:opacity-100 group-data-[selected=true]/row:opacity-100 group-focus-visible/row:opacity-100';

/** A floating surface: menus, popovers, the command list, select content. */
export const menuSurface =
  'z-50 rounded-lg bg-raised p-1.5 text-ink shadow-raised outline-none animate-popover-in';

/** A toast: the floating sheet every toast sits on, the ports wizard's
 *  included (the Toaster puts it on each sonner `<li>`). Its width and the
 *  stack's motion are in index.css, under the sonner block. */
export const toastSurface = `group/toast overflow-hidden rounded-xl bg-raised text-ink shadow-raised ${focusRing}`;

/** A toast's content padding (`ToastView`, the ports wizard). */
export const toastBody = 'px-3 py-2.5';

/** A row in a floating menu; its icons rest in the icon token. That is a
 *  zero-specificity default (`:where`), so an icon that colours itself (a PR's
 *  state, a checkbox's tick) keeps its own. */
export const menuItem =
  'relative flex h-8 cursor-default select-none items-center gap-2 rounded-md px-3 text-sm text-ink outline-none transition-colors [&_svg]:shrink-0 [:where(&)_svg]:text-icon';

/** Radix menu row states: present-or-absent `data-highlighted` / `data-disabled`.
 *  (cmdk writes `data-disabled="false"`, so Command spells its own.) */
export const radixMenuItemStates =
  'data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:opacity-40';

/** A destructive menu row (Delete): fail ink, fail-tinted highlight. */
export const menuItemDestructive =
  'text-state-fail [&_svg]:text-state-fail data-highlighted:bg-state-fail/10';

/** A menu row that opens a submenu: highlighted while it is open. */
export const menuSubTrigger = 'data-[state=open]:bg-hover';

/** A menu's rows of which one holds: a long list scrolls in a combobox list's height. */
export const menuRadioGroup = 'scrollbar-thin-hover relative max-h-65 overflow-y-auto';

/** A figure at the end of such a row, before its tick. */
export const menuRadioDetail = 'type-caption ml-auto shrink-0 pl-4 tabular-nums';

/** A section label inside a menu. */
export const menuLabel = 'type-subheading px-3 pt-2 pb-1';

/** A dialog's cap, within the window whatever its size (`--dialog-max-*`):
 *  every `Dialog` size's and the confirm's. */
export const dialogCap = 'max-h-(--dialog-max-h) max-w-(--dialog-max-w)';

/** 420: a confirm's and a delete's width (`AlertDialogContent`, `Dialog`'s `sm`). */
export const dialogSm = 'w-105';

/** A hairline between menu groups. */
export const menuSeparator = '-mx-1.5 my-1.5 h-px bg-line';

/** A text field's surface: hover-tint fill, no border. */
const fieldSurface =
  'rounded-md bg-hover px-2.5 transition-colors duration-quick ease-settle hover:bg-select';

/** Text fields: the field surface; focus = a subtle line ring on the well. */
export const fieldBase = `w-full min-w-0 ${fieldSurface} text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:bg-well focus-visible:ring-1 focus-visible:ring-line disabled:pointer-events-none disabled:opacity-40`;

/** The field surface on a box around the text field (an icon beside it,
 *  `CommandInput`'s `field`): its focus ring while the field inside has focus. */
export const fieldSurfaceWithin = `${fieldSurface} focus-within:bg-well focus-within:ring-1 focus-within:ring-line`;

/**
 * A pill: one option of a row, the selected one on a select tint, no track or
 * border. `Segmented`'s segments and a pill `Tab` (`ViewTabs`) share it.
 */
export const pillVariants = cva(
  cn(
    'flex min-w-0 items-center justify-center rounded-md font-medium transition-colors [&_svg]:shrink-0',
    focusRing,
  ),
  {
    variants: {
      size: { sm: 'h-6 text-sm', md: 'h-7 text-sm' },
      fullWidth: { true: 'flex-1', false: '' },
      tight: { true: 'gap-1 px-1.5', false: 'gap-1.5 px-2.5' },
      selected: { true: 'text-ink', false: 'text-ink-2 hover:text-ink' },
      // The selected tint is a `TabIndicator` the row slides under its
      // pills (`PillTabIndicator`), not the pill's own.
      indicated: { true: '', false: '' },
    },
    compoundVariants: [{ selected: true, indicated: false, className: 'bg-select' }],
    defaultVariants: { fullWidth: false, tight: false, selected: false, indicated: false },
  },
);
