import {
  confirmQueue,
  confirmWith,
  fileManagerName,
  ipc,
  toast,
  unwrap,
  type ConfirmOptions,
  type LinkOptions,
} from '@renderer/platform';
import { selectActiveTask, selectTaskById, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { openFileLink } from '@renderer/features/editor';
import {
  rememberFileType,
  rememberScheme,
  type LinkAsk,
  type LinkOutcome,
  type LinkSettings,
} from '@shared/links';
import { visibleText } from '@shared/visibleText';

/** A scheme is as long as the link allows; a toast title isn't. */
const MAX_SHOWN_SCHEME = 40;

/**
 * Opens a link through main's opener (D167): main decides what it may do,
 * and this asks the person, says why nothing opened, or opens a task's file in
 * Dash.
 */
export async function openLink(url: string, { text }: LinkOptions = {}): Promise<void> {
  if (stillAsking()) return;
  try {
    const taskId = selectActiveTask(useProjects.getState())?.id;
    await settle(unwrap(await ipc().linksOpen({ url, taskId, text })));
  } catch (error) {
    toast.error("Couldn't open the link", {
      description: error instanceof Error ? error.message : String(error),
    });
  }
}

async function settle(outcome: LinkOutcome): Promise<void> {
  switch (outcome.status) {
    case 'opened':
      return;
    case 'inDash': {
      const task = selectTaskById(useProjects.getState(), outcome.taskId);
      if (task) await openFileLink(task.path, outcome.path, outcome.line, outcome.col);
      else toast.warning('The task this link opens in is gone.');
      return;
    }
    case 'confirm':
      return ask(outcome.ticket, outcome.ask);
    case 'noHandler':
      toast.warning(`No app on this computer opens ${shownScheme(outcome.scheme)} links.`);
      return;
    case 'refused':
      refused(outcome);
  }
}

/** Asks, and redeems the ticket on Open; a ticked box is kept only once the link opened. */
async function ask(ticket: string, request: LinkAsk): Promise<void> {
  // Checked again: another link may have raised its ask while main answered this one.
  if (stillAsking()) return;
  const { confirmed, checked } = await confirmWith(question(request));
  if (!confirmed) return;
  const outcome = unwrap(await ipc().linksConfirm({ ticket }));
  // A link that changed while asked (D171) isn't the one the person agreed never to be asked about.
  const kept = checked && outcome.status === 'opened' ? remember(request) : null;
  if (kept) useSettings.getState().setLinks(kept);
  await settle(outcome);
}

/** A new ask would cancel the one up (`confirmWith`), so a link that arrives meanwhile is dropped. */
function stillAsking(): boolean {
  if (!confirmQueue.asking()) return false;
  toast.info('Finish the open question first, then click the link again.');
  return true;
}

/** A text question's title, by where the link goes. */
const TEXT_TITLE = {
  page: (name: string) => `Open a page on\n${name}?`,
  mail: (name: string) => `Write to\n${name}?`,
  app: (name: string) => `Open in ${name}?`,
  file: (name: string) => `Open\n${name}?`,
};

function question(request: LinkAsk): ConfirmOptions {
  if (request.kind === 'text') {
    // The destination on a line of its own, so a host's registrable domain stays in view; the
    // text on its own, outside any quote it could close to append its own words (D186).
    return {
      title: TEXT_TITLE[request.destination](request.name),
      message: `The link reads:\n${request.text}\n\nIt goes to ${request.href}`,
      confirmLabel: 'Open link',
      focusCancel: true,
    };
  }
  if (request.kind === 'app') {
    return {
      title: `Open in ${request.appName}?`,
      message: request.url,
      checkbox: `Don't ask again for ${shownScheme(request.scheme)} links`,
      confirmLabel: 'Open',
      focusCancel: true,
    };
  }
  if (request.action === 'reveal') {
    return {
      title: `Show ${request.name} in ${fileManagerName()}?`,
      message: `${request.path}\n\nDash doesn't open files of this type.`,
      confirmLabel: 'Show',
      focusCancel: true,
    };
  }
  return {
    title: `Open ${request.name}?`,
    message: request.path,
    checkbox: request.rememberable ? `Don't ask again for .${request.ext} files` : undefined,
    confirmLabel: 'Open',
    focusCancel: true,
  };
}

/** What a ticked box keeps; a text question offers none. */
function remember(request: LinkAsk): ((links: LinkSettings) => LinkSettings) | null {
  if (request.kind === 'app') return (links) => rememberScheme(links, request.scheme);
  if (request.kind === 'file') return (links) => rememberFileType(links, request.ext);
  return null;
}

function refused({ reason, scheme }: Extract<LinkOutcome, { status: 'refused' }>): void {
  const named = scheme ? `${shownScheme(scheme)} links` : 'links like this';
  switch (reason) {
    case 'unknown':
      toast.warning(`Dash doesn't open ${named}.`, {
        action: { label: 'Settings', onClick: showLinkSettings },
      });
      return;
    case 'denied':
      toast.warning(`Dash never opens ${named}.`);
      return;
    case 'remote-file':
      toast.warning("Dash doesn't open files on network shares.");
      return;
    case 'malformed':
      toast.warning("That link isn't one Dash can open.");
      return;
    case 'changed':
      toast.warning('That link changed since you were asked; nothing was opened.');
  }
}

function shownScheme(scheme: string): string {
  return `${visibleText(scheme, MAX_SHOWN_SCHEME)}:`;
}

/** Settings › Links, where the person adds a link type. */
function showLinkSettings(): void {
  const ui = useUi.getState();
  ui.setSettingsInitialTab('links');
  ui.setShowSettings(true);
}
