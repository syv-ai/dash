/**
 * The app's toasts, as a queue here so stores and boot modules can toast
 * without importing ui. Every toast is a `ToastView` on the Toaster's surface:
 * `app/hosts/ToastHost` is the one host, and it draws what this queue hands
 * it. Durations, dedupe and the focus gate come from `toastPolicy`; no caller
 * passes a duration.
 *
 * Same kind and title (or the same `key`) → one toast, updated in place, its
 * countdown restarted: an IPC failing in a loop gives one toast, not a stack.
 *
 * Nothing here reads a store: which toasts are muted comes from the policy
 * `setToastPolicy` installs at start-up. A toast raised before the host
 * mounts waits for it.
 */
import type { ReactElement } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { FixPage } from '@shared/fixPages';
import type { ToastKind, ToastPayload } from '@shared/toast';
import { caught } from '@shared/caught';
import { problemOf } from './ipc';
import { openLink } from './links';
import {
  LASTING_TOAST_DURATION,
  STICKY_OFFER_DURATION,
  TOAST_DURATION,
  copiedContent,
  createFocusGate,
  fromPayload,
  toastId,
  type ToastVariant,
} from './toastPolicy';

export type ToastAction = { label: string; onClick: () => void };

export interface ToastOptions {
  /** A sentence under the title. */
  description?: string;
  /** All of what `description` shortens, for the tooltip. */
  whole?: string;
  /** Dash's page for the fix (`Problem.link`), a link under the description. */
  link?: FixPage;
  /** A meta line under the title: a task name, a path. */
  meta?: string;
  /** Collapses repeats into one toast; defaults to kind + title. */
  key?: string;
  action?: ToastAction;
  /** A condition that lasts (duplicate task directories): stays 20 s. */
  lasting?: boolean;
}

export interface OfferOptions extends Omit<ToastOptions, 'lasting'> {
  action: ToastAction;
  icon?: LucideIcon;
  /** `updates` is muted by the policy's `updateNotifications`. */
  topic?: 'updates';
  /** Stays until acted on or closed (`STICKY_OFFER_DURATION`), for an offer
   *  that holds something the person would otherwise lose. */
  sticky?: boolean;
  /** The toast closed by the person's hand: its ✕, or after its action. */
  onDismiss?: () => void;
}

export type ToastResult = { kind: ToastKind; title: string; description?: string };

/** What the person has muted. */
export interface ToastPolicy {
  /** Offers on the `updates` topic show. */
  updateNotifications: boolean;
}

/** One toast for the host to draw as a `ToastView`. */
export interface ShownToast extends Omit<ToastOptions, 'key' | 'lasting'> {
  id: string;
  kind: ToastVariant;
  title: string;
  duration: number;
  icon?: LucideIcon;
  onDismiss?: () => void;
}

/** What the host does with the queue: draw, draw its own content, or remove. */
export type ToastCommand =
  | { type: 'show'; toast: ShownToast }
  | {
      type: 'custom';
      id: string;
      render: (id: string | number) => ReactElement;
      dismissible?: boolean;
    }
  | { type: 'dismiss'; id: string };

export type ToastHost = (command: ToastCommand) => void;

let policy: (() => ToastPolicy) | null = null;
let host: ToastHost | null = null;
const waiting: ToastCommand[] = [];

/** Where the muted topics come from; until it is set, every toast shows. */
export function setToastPolicy(next: (() => ToastPolicy) | null): void {
  policy = next;
}

/** The host takes every command, the ones raised before it came first.
 *  Returns its detach; commands queue again until the next host. */
export function attachToastHost(next: ToastHost): () => void {
  host = next;
  for (const command of waiting.splice(0)) next(command);
  return () => {
    if (host === next) host = null;
  };
}

function send(command: ToastCommand): void {
  if (host) host(command);
  else waiting.push(command);
}

function show(toast: ShownToast): string {
  send({ type: 'show', toast });
  return toast.id;
}

function simple(kind: ToastKind) {
  return (title: string, o: ToastOptions = {}): string => {
    const { key, lasting, ...view } = o;
    return show({
      ...view,
      id: toastId(kind, title, key),
      kind,
      title,
      duration: lasting ? LASTING_TOAST_DURATION : TOAST_DURATION[kind],
    });
  };
}

/** Offers wait until the window has focus (sonner keeps counting while Dash
 *  is visible behind another app). Made on first use: tests import this
 *  module's callers under plain Node. */
let focusGate: ReturnType<typeof createFocusGate> | null = null;
function offerGate() {
  if (!focusGate) {
    const gate = createFocusGate(() => document.hasFocus());
    window.addEventListener('focus', () => gate.flush());
    focusGate = gate;
  }
  return focusGate;
}

export const toast = {
  info: simple('info'),
  success: simple('success'),
  warning: simple('warning'),
  error: simple('error'),

  /** `title` for something that didn't happen, with the caught error's
   *  message and fix page (`problemOf`) under it; a fault among them is reported. */
  failure(title: string, error: unknown): string {
    caught('toast', error);
    const { message, link } = problemOf(error);
    return toast.error(title, { description: message, ...(link ? { link } : {}) });
  },

  /** "Copied <what>", for a copy from a menu or shortcut (a copy button
   *  confirms in place instead). */
  copied(what: string, text: string): string {
    const content = copiedContent(what, text);
    return show({
      ...content,
      id: toastId('copied', content.title),
      kind: 'copied',
      duration: TOAST_DURATION.copied,
    });
  },

  /** News with one action: waits for focus, keeps its ✕, stays 20 s. */
  offer(title: string, o: OfferOptions): void {
    const { key, topic, sticky, ...view } = o;
    if (topic === 'updates' && policy && !policy().updateNotifications) return;
    const id = toastId('offer', title, key);
    const duration = sticky ? STICKY_OFFER_DURATION : TOAST_DURATION.offer;
    offerGate().run(() => show({ ...view, id, kind: 'offer', title, duration }));
  },

  /** One toast for work in flight that becomes its result; `success`
   *  returning null dismisses it. Resolves or rejects as `work` does. */
  progress<T>(
    work: Promise<T>,
    m: {
      loading: string;
      success: (t: T) => ToastResult | null;
      error: (e: unknown) => ToastResult;
    },
  ): Promise<T> {
    const id = toastId('progress', m.loading);
    show({ id, kind: 'progress', title: m.loading, duration: TOAST_DURATION.progress });
    const settle = (r: ToastResult | null) => {
      if (!r) send({ type: 'dismiss', id });
      else show({ ...r, id, duration: TOAST_DURATION[r.kind] });
    };
    work.then(
      (t) => settle(m.success(t)),
      (e: unknown) => settle(m.error(e)),
    );
    return work;
  },

  /** A persistent toast with its own content (the ports wizard), on the same surface. */
  custom(
    key: string,
    render: (id: string | number) => ReactElement,
    o: { dismissible?: boolean } = {},
  ): void {
    send({ type: 'custom', id: key, render, dismissible: o.dismissible });
  },

  dismiss(key: string): void {
    send({ type: 'dismiss', id: key });
  },

  /** A toast main raised (`toastRenderer`); a link becomes an "Open" action. */
  fromMain(p: ToastPayload): void {
    const { link, ...t } = fromPayload(p);
    show({
      ...t,
      action: link && {
        label: link.label,
        onClick: () => void openLink(link.url),
      },
    });
  },
};
