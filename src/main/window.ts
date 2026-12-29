import { BrowserWindow, screen } from 'electron';
import * as path from 'path';
import { pageGuard } from '@main/services/editor';
import { ptyRegistry } from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { wizardHost } from '@main/wizard';
import { followFrameKeys } from '@main/utils/frameKeys';
import { applyZoom } from './zoom';
import { caught } from '@shared/caught';
import type { LinkOpener } from '@main/utils/linkOpener';
import { launchBounds } from '@main/utils/launchBounds';
import { mayNavigate } from '@main/utils/navigation';
import { realData } from '@main/utils/realData';
import { onPageEnd } from '@main/utils/senderWatches';

/**
 * Vite's address in a dev run, else null. DASH_DEV_URL lets a second dev
 * instance use a server on another port; vite.config.ts serves the same one.
 */
export const DEV_URL = process.argv.includes('--dev')
  ? process.env.DASH_DEV_URL || 'http://localhost:3000'
  : null;

/**
 * Size the window again by the desktop's text scale (GNOME's text size). On
 * Wayland, Chromium draws the window larger by it but reports the display
 * without it, so the window would run off the screen; only the page can tell.
 * Before the first show its device pixels carry the text scale alone, not yet
 * the display's; times its width, they are the same at any zoom. A window
 * already shown (a second launch brings it to the front) keeps its size.
 */
async function fitTextScale(window: BrowserWindow): Promise<void> {
  const { workArea } = screen.getDisplayMatching(window.getBounds());
  const devicePx = (await window.webContents.mainFrame.executeJavaScript(
    'innerWidth * devicePixelRatio',
  )) as number;
  if (window.isVisible()) return;
  const textScale = devicePx / window.getContentBounds().width;
  const { width, height } = launchBounds({
    ...workArea,
    width: Math.round(workArea.width / textScale),
    height: Math.round(workArea.height / textScale),
  });
  window.setSize(width, height);
}

/**
 * Dash's window, with its page's lifecycle wired here so a window reopened from
 * the Dock (macOS) gets the same as the first.
 */
export function createWindow(links: Pick<LinkOpener, 'fromWindow'>): BrowserWindow {
  // The display the person is on, which a second monitor makes other than the primary.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  // Its least size is the zoom's (`applyZoom`).
  const mainWindow = new BrowserWindow({
    ...launchBounds(workArea),
    title: 'Dash',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: false,
      preload: path.join(__dirname, 'preload.js'),
      // A preview's page whose script focuses a field would take what the person types in a
      // terminal: with this, a frame gets the focus only once the person has clicked into it.
      enableBlinkFeatures: 'BlockingFocusWithoutUserActivation',
    },
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'customButtonsOnHover' as const, frame: false }
      : {}),
    show: false,
  });

  if (process.platform === 'win32') {
    mainWindow.setMenu(null);
  }

  // Told apart from the installed Dash in the Window menu and Mission Control
  // (the Dock shows the app's name); the page's own <title> would replace it.
  if (realData() !== 'off') {
    mainWindow.setTitle('Dash (real data)');
    mainWindow.on('page-title-updated', (event) => event.preventDefault());
  }

  // One step in by default, or the user's level (zoom.ts).
  applyZoom(mainWindow);

  const show = () => {
    mainWindow.show();
    telemetryService.captureStarted(process.uptime() * 1_000);
  };
  mainWindow.once('ready-to-show', () => {
    if (process.env.XDG_SESSION_TYPE !== 'wayland') return show();
    void fitTextScale(mainWindow)
      .catch((err: unknown) => caught('window.fitTextScale', err))
      .then(show);
  });

  const page = mainWindow.webContents;
  // Kill the PTYs this window owns on close (⌘W on macOS).
  mainWindow.on('close', () => ptyRegistry.killByOwner(page));
  // A reload or a crash drops the page that started the agent panes' attach
  // clients, and the next page never re-adopts them (shells it does). Released
  // at the commit of the next page, before its scripts run.
  onPageEnd(page, () => ptyRegistry.releasePage(page));
  // A wizard's toast dies with the renderer, so tear every wizard down (and
  // clear the session suppression set) and the fresh renderer re-offers
  // anything still relevant.
  onPageEnd(page, () => void wizardHost().handleRendererReload());

  // A new window is a link leaving the app (an editor preview's links all
  // are): it goes through main's link opener, never into a window of its own.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    links.fromWindow(url, mainWindow);
    return { action: 'deny' };
  });
  // Nothing navigates the app away, nor an editor preview's frame (`navigation.ts`).
  page.on('will-frame-navigate', (event) => {
    const { url, isMainFrame, frame, initiator } = event;
    const from = isMainFrame ? page.getURL() : (frame?.url ?? '');
    // Only the window's own page has no parent.
    const byWindow = initiator?.parent === null;
    if (!mayNavigate({ url, isMainFrame, from, byWindow })) event.preventDefault();
  });
  // Dash's shortcuts, pressed while the keyboard is in a frame.
  followFrameKeys(page);
  // A preview's page that floods Dash is ended.
  pageGuard.follow(page);
  // WebRTC only through the session's proxy, which leads nowhere (`pageLimits.ts`).
  page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');

  if (DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
    // DevTools is opened on demand (Cmd+Opt+I) rather than auto-opened — an
    // auto-opened DevTools frontend spams the terminal with Chromium's
    // "Autofill.enable wasn't found" CDP error on every boot.
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'renderer', 'index.html'));
  }

  return mainWindow;
}
