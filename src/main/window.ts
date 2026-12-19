import { BrowserWindow, screen } from 'electron';
import * as path from 'path';
import { ptyRegistry } from '@main/services/session';
import { TelemetryService } from '@main/services/telemetry';
import { wizardHost } from '@main/wizard';
import { applyZoom } from './zoom';
import type { LinkOpener } from '@main/utils/linkOpener';
import { launchBounds, minWindowSize } from '@main/utils/launchBounds';
import { mayNavigate } from '@main/utils/navigation';
import { realData } from '@main/utils/realData';
import { onPageEnd } from '@main/utils/senderWatches';

const isDev = process.argv.includes('--dev');

/**
 * Dash's window, with its page's lifecycle wired here so a window reopened from
 * the Dock (macOS) gets the same as the first.
 */
export function createWindow(links: Pick<LinkOpener, 'fromWindow'>): BrowserWindow {
  // The display the person is on, which a second monitor makes other than the primary.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const min = minWindowSize(workArea);
  const mainWindow = new BrowserWindow({
    ...launchBounds(workArea),
    minWidth: min.width,
    minHeight: min.height,
    title: 'Dash',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: false,
      preload: path.join(__dirname, 'preload.js'),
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

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    TelemetryService.captureStarted(process.uptime() * 1_000);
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
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!mayNavigate(event.url, event.isMainFrame, mainWindow.webContents.getURL())) {
      event.preventDefault();
    }
  });

  if (isDev) {
    // DASH_DEV_URL lets a second dev instance use a Vite server on another
    // port; vite.config.ts serves the same one.
    void mainWindow.loadURL(process.env.DASH_DEV_URL || 'http://localhost:3000');
    // DevTools is opened on demand (Cmd+Opt+I) rather than auto-opened — an
    // auto-opened DevTools frontend spams the terminal with Chromium's
    // "Autofill.enable wasn't found" CDP error on every boot.
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'renderer', 'index.html'));
  }

  return mainWindow;
}
