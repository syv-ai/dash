import * as React from 'react';
import { cn } from '@renderer/lib';
import { fieldBase } from './styles';

/** Grow with the text between `minRows` (default 1) and `maxRows` (default
 *  unbounded), scrolling past the cap, instead of a fixed, resizable box. */
export interface AutoGrow {
  minRows?: number;
  maxRows?: number;
}

const bare =
  'w-full min-w-0 bg-transparent leading-relaxed text-ink outline-none placeholder:text-ink-3';

const variants = {
  /** A filled field, styled as `Input`. */
  field: cn(fieldBase, 'py-1.5'),
  /** A field for code (a script, command arguments): mono. */
  code: cn(fieldBase, 'py-1.5 font-mono'),
  /** Bare text on its surface (a popover's comment draft): no fill, no ring. */
  bare: cn(bare, 'text-base'),
  /** `bare`, at the size of the conversation it is written into (`type-prose`). */
  prose: cn(bare, 'text-md'),
};

interface NamedStretch {
  start: number;
  end: number;
}

interface TextareaProps extends React.ComponentProps<'textarea'> {
  variant?: keyof typeof variants;
  autoGrow?: AutoGrow;
  /** Stretches of its text, in order, that name something: they take the `named`
   *  ink. For a field that grows, on a bare surface, whose `value` is the caller's. */
  named?: readonly NamedStretch[];
}

/** `py-1.5`, which a height in lines comes on top of. */
const PADDED = '0.75rem';
const paddingY: Record<keyof typeof variants, string> = {
  field: PADDED,
  code: PADDED,
  bare: '0px',
  prose: '0px',
};

/**
 * Multi-line text field. With `autoGrow`, it fits its text. The browser sizes it
 * (`field-sizing`): measuring it by hand would collapse it for a moment, and
 * what shares its column (a conversation at its end) would lose its scroll.
 */
export function Textarea(props: TextareaProps) {
  const { named, ...rest } = props;
  return named ? <InkedTextarea {...rest} named={named} /> : <PlainTextarea {...rest} />;
}

/** The space each side of a text in lines, `autoGrow`'s. */
const heightOf = (rows: number, variant: keyof typeof variants) =>
  `calc(${rows}lh + ${paddingY[variant]})`;

/**
 * A field draws its text in one ink, so where it names something the text is
 * drawn over it and the field's own left clear: its caret, selection and
 * spelling marks show through. The two are one cell of a grid that scrolls, so
 * they wrap at one width and can't scroll apart. While an input method composes,
 * its marks are the field's to draw, so the field has its text back.
 */
function InkedTextarea({
  named,
  className,
  variant = 'field',
  autoGrow,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: Omit<TextareaProps, 'named' | 'style'> & Required<Pick<TextareaProps, 'named'>>) {
  const [composing, setComposing] = React.useState(false);
  const isInked = named.length > 0 && !composing;
  const cell = 'col-start-1 row-start-1';
  return (
    <div
      className={cn(variants[variant], 'scrollbar-thin-hover grid overflow-y-auto', className)}
      style={{ maxHeight: autoGrow?.maxRows && heightOf(autoGrow.maxRows, variant) }}
    >
      <PlainTextarea
        {...props}
        variant={variant}
        autoGrow={{ minRows: autoGrow?.minRows }}
        className={cn(cell, 'overflow-hidden', isInked && '[-webkit-text-fill-color:transparent]')}
        // The box around it scrolls: a gutter here would wrap its text sooner than the one over it.
        style={{ scrollbarGutter: 'auto' }}
        onCompositionStart={(e) => {
          setComposing(true);
          onCompositionStart?.(e);
        }}
        onCompositionEnd={(e) => {
          setComposing(false);
          onCompositionEnd?.(e);
        }}
      />
      {isInked && (
        <div
          aria-hidden
          className={cn(cell, 'pointer-events-none whitespace-pre-wrap wrap-break-word')}
        >
          {inked(String(props.value ?? ''), named)}
        </div>
      )}
    </div>
  );
}

function inked(text: string, named: readonly NamedStretch[]): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const { start, end } of named) {
    parts.push(
      text.slice(at, start),
      <span key={start} className="text-named">
        {text.slice(start, end)}
      </span>,
    );
    at = end;
  }
  return [...parts, text.slice(at)];
}

function PlainTextarea({ className, variant = 'field', autoGrow, style, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(
        'scrollbar-thin-hover',
        variants[variant],
        autoGrow ? 'field-sizing-content resize-none' : 'min-h-16 resize-y',
        className,
      )}
      style={
        autoGrow
          ? {
              minHeight: heightOf(autoGrow.minRows ?? 1, variant),
              maxHeight: autoGrow.maxRows && heightOf(autoGrow.maxRows, variant),
              ...style,
            }
          : style
      }
      {...props}
    />
  );
}
