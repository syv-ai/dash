import * as React from 'react';
import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type { LucideIcon } from 'lucide-react';
import { Keys } from './kbd';
import { useShortcutTarget } from './shortcut-hints';

/** The window's top strip doubles as the macOS titlebar drag region; keep
 *  tooltips out of it so a header button's tooltip flips below. */
const COLLISION_PADDING = { top: 40, right: 8, bottom: 8, left: 8 };

/** One fact of a tooltip, read as a line of text: the label muted, the
 *  value in full ink after it ("Resets Thu 09:00"). */
export interface TooltipLine {
  label: React.ReactNode;
  value: React.ReactNode;
}

/**
 * A rich tooltip: a title line (an optional icon before it, the shortcut's
 * keycaps after it), then running text, then lines of facts, each optional
 * but the title. Still a label: nothing in it can be clicked (that is
 * `HoverCard`'s job).
 */
export interface RichTooltip {
  title: React.ReactNode;
  icon?: LucideIcon;
  /** Keycaps, in order: `['⌘', 'W']` (`chordKeys` gives them); also the
   *  trigger's hint while the reveal key is held (`ShortcutHints`). */
  shortcut?: readonly string[];
  body?: React.ReactNode;
  lines?: readonly TooltipLine[];
}

/** What a tooltip shows: plain text (or any node), shown as a card's title,
 *  or a rich card. Empty (`undefined`, `null`, `''`, `false`) shows no
 *  tooltip at all. */
export type TooltipContent = React.ReactNode | RichTooltip;

const isEmpty = (content: TooltipContent): boolean =>
  content === undefined || content === null || content === '' || content === false;

export function isRichTooltip(content: TooltipContent): content is RichTooltip {
  return (
    typeof content === 'object' &&
    content !== null &&
    !React.isValidElement(content) &&
    !(Symbol.iterator in content) &&
    'title' in content
  );
}

interface TooltipProps {
  content: TooltipContent;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** Hover delay in ms before the tooltip shows. */
  delay?: number;
  /** Controlled visibility (e.g. pinned open in the primitives gallery). */
  open?: boolean;
  /** Opens on hover only, not on keyboard focus: a roving list's rows, where
   *  the arrows move focus row by row and a tip at each would trail along. */
  hoverOnly?: boolean;
  /** One element; it becomes the trigger (Radix `asChild`), so it must forward
   *  its ref and spread props — a Radix trigger or `IconButton` both do. */
  children: React.ReactElement;
}

/** How a tooltip inside another's trigger (a row's copy button) says it is
 *  showing: the outer one stays shut meanwhile, so only the innermost shows,
 *  as the browser's own `title` does. */
const NestedShown = React.createContext<((delta: 1 | -1) => void) | null>(null);

/**
 * Hover label for a control, on Radix Tooltip: always the one card, plain
 * text being its title alone. Text wraps at a readable width and honours
 * `\n`. Opens on hover after `delay`, and on keyboard focus: `:focus-visible`,
 * so not when a dialog opened by a press autofocuses a button. A text field
 * matches that however it got the focus, a press or a script's `focus()`, so
 * focus never opens a field's. Empty content keeps it shut; the trigger stays wrapped either
 * way, so content that comes and goes (a count moving into the tip) never
 * remounts, or unfocuses, the child.
 *
 * Wrapping another Radix trigger (`<Tooltip><PopoverTrigger asChild>…`) works,
 * but the tooltip's `data-state` wins on the shared element: style the open
 * state with `aria-expanded:` rather than `data-[state=open]:`.
 */
export function Tooltip({
  content,
  side = 'top',
  delay = 1000,
  open,
  hoverOnly = false,
  children,
}: TooltipProps) {
  // Always controlled, so a pinned `open` coming and going, or content
  // emptying, never flips Radix between controlled and uncontrolled.
  const [hovered, setHovered] = React.useState(false);
  const [innerShown, setInnerShown] = React.useState(0);
  const tellOuter = React.useContext(NestedShown);
  const empty = isEmpty(content);
  // Its trigger shows the shortcut as a hint too, while the reveal key is held.
  const shortcutTarget = useShortcutTarget(
    !empty && isRichTooltip(content) ? content.shortcut : undefined,
  );
  const shown = !empty && innerShown === 0 && (open ?? hovered);
  React.useEffect(() => {
    if (!shown || !tellOuter) return;
    tellOuter(1);
    return () => tellOuter(-1);
  }, [shown, tellOuter]);
  const tellThis = React.useCallback((delta: 1 | -1) => setInnerShown((n) => n + delta), []);
  return (
    <NestedShown.Provider value={tellThis}>
      <TooltipPrimitive.Provider delayDuration={delay} skipDelayDuration={300}>
        <TooltipPrimitive.Root open={shown} onOpenChange={setHovered}>
          <TooltipPrimitive.Trigger
            ref={shortcutTarget}
            asChild
            // A trigger keeps the pointer inside a `stretch-host`, so it can show its tip.
            data-tip={empty ? undefined : ''}
            onFocus={(e) => {
              // Radix skips its own focus handler when this one prevents default.
              const field = e.currentTarget.matches('input, textarea');
              if (hoverOnly || field || !e.currentTarget.matches(':focus-visible')) {
                e.preventDefault();
              }
            }}
          >
            {children}
          </TooltipPrimitive.Trigger>
          {!empty && (
            <TooltipPanel side={side}>
              <TooltipCard {...(isRichTooltip(content) ? content : { title: content })} />
            </TooltipPanel>
          )}
        </TooltipPrimitive.Root>
      </TooltipPrimitive.Provider>
    </NestedShown.Provider>
  );
}

/** A rich tooltip's layout, on its own (the gallery shows it pinned). */
export function TooltipCard({ title, icon: Icon, shortcut, body, lines }: RichTooltip) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {Icon && <Icon size={14} strokeWidth={1.8} className="shrink-0 text-icon" />}
        <span className="min-w-0 type-heading">{title}</span>
        {shortcut && shortcut.length > 0 && (
          <Keys keys={shortcut} className="ml-auto shrink-0 pl-2" />
        )}
      </div>
      {body !== undefined && body !== null && body !== '' && (
        <div className="type-body text-pretty">{body}</div>
      )}
      {lines && lines.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {lines.map((line, i) => (
            <p key={i} className="type-body tabular-nums">
              <span className="type-label">{line.label}</span> {line.value}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function TooltipPanel({
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={COLLISION_PADDING}
        className="z-[9999] w-max max-w-80 whitespace-pre-line break-words rounded-md bg-raised px-3 py-2 shadow-raised animate-tooltip-in"
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
