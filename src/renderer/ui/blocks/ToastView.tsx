import type * as React from 'react';
import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check, Copy, Info, Loader2, TriangleAlert, X } from 'lucide-react';
import type { ToastKind } from '@shared/toast';
import { cn, isFixPage, type FixPage } from '@renderer/lib';
import { IconButton } from '@renderer/ui/components';
import { useOnResize } from '@renderer/ui/hooks';
import { Button, TextLink, toastBody, Tooltip, FailMark } from '@renderer/ui/primitives';

/** Whether a line-clamped child cuts its text, so the whole of it can go in
 *  a tooltip: measured as the text changes and as the toast resizes. */
function useClamped<T extends HTMLElement>(text: string) {
  const [clamped, setClamped] = useState(false);
  const ref = useOnResize<T>(
    (_, el) => setClamped([...el.children].some((c) => c.scrollHeight > c.clientHeight + 1)),
    { remeasureOn: text },
  );
  return [ref, clamped] as const;
}

export type ToastViewKind = ToastKind | 'copied' | 'offer' | 'progress';

const ICONS: Record<Exclude<ToastViewKind, 'offer' | 'error'>, LucideIcon> = {
  info: Info,
  success: Check,
  warning: TriangleAlert,
  copied: Copy,
  progress: Loader2,
};

interface ToastViewProps {
  id: string;
  kind: ToastViewKind;
  title: string;
  /** A sentence: `type-body`. */
  description?: string;
  /** All of what `description` shortens: the tooltip says it, cut or not. */
  whole?: string;
  /** Dash's page for the fix, on its own line under the description: never cut by its clamp. */
  link?: FixPage;
  /** A meta line (a task name, a path): `type-caption`. */
  meta?: string;
  action?: { label: string; onClick: () => void };
  /** An offer's own icon; other kinds take theirs from the kind. */
  icon?: LucideIcon;
  /** Removes the toast: its ✕, and after its action runs. */
  onDismiss: () => void;
}

/**
 * One toast's row. The ✕ shows on hover or focus for a transient toast, always
 * for an offer or an error (the ones worth a deliberate dismissal). An error
 * is announced at once (`role="alert"`), everything else politely through
 * sonner's live region.
 */
export function ToastView({
  id,
  kind,
  title,
  description,
  whole = description,
  link,
  meta,
  action,
  icon,
  onDismiss,
}: ToastViewProps) {
  const Icon = kind === 'offer' ? (icon ?? Info) : kind === 'error' ? null : ICONS[kind];
  const alwaysDismiss = kind === 'offer' || kind === 'error';
  const [textRef, clamped] = useClamped<HTMLDivElement>(`${title}\n${description ?? ''}`);
  return (
    <ToastRow
      data-toast-id={id}
      role={kind === 'error' ? 'alert' : undefined}
      className={toastBody}
      icon={
        Icon ? (
          <Icon
            size={14}
            strokeWidth={1.8}
            aria-hidden
            className={cn('text-icon', kind === 'progress' && 'animate-spin')}
          />
        ) : (
          <FailMark />
        )
      }
    >
      {/* Text past three lines is cut; the tooltip then carries all of it. */}
      <Tooltip content={clamped || whole !== description ? { title, body: whole } : ''} delay={400}>
        <div ref={textRef} className="min-w-0 flex-1">
          <p className="type-heading line-clamp-3">{title}</p>
          {description && (
            <p className="type-body line-clamp-3 whitespace-pre-line">{description}</p>
          )}
          {isFixPage(link) && (
            <p className="type-body truncate-control">
              <TextLink href={link}>{link}</TextLink>
            </p>
          )}
          {meta && <p className="type-caption truncate">{meta}</p>}
        </div>
      </Tooltip>
      {(action || kind !== 'progress') && (
        <div className="-my-0.75 flex shrink-0 items-center gap-1">
          {action && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                action.onClick();
                onDismiss();
              }}
            >
              {action.label}
            </Button>
          )}
          {kind !== 'progress' && (
            <span
              className={cn(
                'inline-flex',
                !alwaysDismiss &&
                  'opacity-0 group-hover/toast:opacity-100 group-focus-within/toast:opacity-100',
              )}
            >
              <IconButton size="sm" title="Dismiss" onClick={onDismiss}>
                <X size={14} strokeWidth={1.8} />
              </IconButton>
            </span>
          )}
        </div>
      )}
    </ToastRow>
  );
}

/** A toast's icon beside what it says, the icon centred on the first line
 *  (`ToastView`, the ports wizard's screens). */
export function ToastRow({
  icon,
  className,
  children,
  ...props
}: React.ComponentProps<'div'> & { icon: React.ReactNode }) {
  return (
    <div className={cn('flex items-start gap-2.5', className)} {...props}>
      <span className="flex h-5 shrink-0 items-center">{icon}</span>
      {children}
    </div>
  );
}
