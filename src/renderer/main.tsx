import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/AppShell';
import './index.css';
import { boot, BOOT_ORDER, GALLERY_ORDER, startedModules } from './app/boot';
import { dashSmoke, type DashSmoke } from './app/smokeHandle';
import { bus, installElectronApiStub, reportError, writeClipboard } from './platform';
import { openFileLink } from '@renderer/features/editor';
import { setFileLinkOpener } from '@renderer/features/terminal';
import { loadMainSettings } from '@renderer/state/settings';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { ErrorBoundary } from '@renderer/ui/components';

// `?gallery` shows the primitives gallery instead of the app (dev only: the
// branch is dead code in production builds, so the gallery isn't bundled).
const gallery = import.meta.env.DEV && new URLSearchParams(window.location.search).has('gallery');

// Boot before the first render, so it sees hydrated settings and live stores.
// The gallery runs in a plain browser with no preload bridge: it gets the stub
// first, and its own short order.
const order = gallery ? GALLERY_ORDER : BOOT_ORDER;

// For the CDP smoke run: `__dashBus.counts()` shows the handlers per channel,
// `__dashBoot()` the modules that started, `__dashBootOrder` the ones this
// page boots. A production build drops the branch, and the handle with it.
if (import.meta.env.DEV) {
  window.__dashBus = bus;
  window.__dashBoot = startedModules;
  window.__dashBootOrder = order.map((module) => module.name);
  window.__dashSmoke = dashSmoke;
}

if (gallery) installElectronApiStub();
else await loadMainSettings();
const stop = boot(order);
// A boot module is never hot-swapped (this file accepts no hot update, so a
// change to one reloads the page); this only guards against a second boot if
// that ever changes.
import.meta.hot?.dispose(stop);

// A terminal's link is the open task's: read at the click, as another may be open by the time it is found.
setFileLinkOpener((...link) => openFileLink(selectActiveTask(useProjects.getState()), ...link));

declare global {
  interface Window {
    /** Dev only: the boot modules that started, in order, for the CDP smoke script. */
    __dashBoot?: () => readonly string[];
    /** Dev only: the boot modules this page boots, in order, for the CDP smoke script. */
    __dashBootOrder?: readonly string[];
    /** Dev only: what the CDP smoke script reaches in the page. */
    __dashSmoke?: DashSmoke;
  }
}

// React 19 hands render errors here instead of logging them itself, so log
// as it would, then report. A boundary's catch (`ErrorBoundary`: the root
// below, one per area in App, and one per live page) reports here too, as `react-caught`.
const root = ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: (error, info) => {
    console.error(error, info.componentStack);
    reportError('react-uncaught', error);
  },
  onCaughtError: (error, info) => {
    console.error(error, info.componentStack);
    reportError('react-caught', error);
  },
});

if (gallery) {
  void import('./app/gallery/Gallery').then(({ Gallery, galleryTheme, showTheme }) => {
    // Over the theme the settings module set at boot.
    const theme = galleryTheme();
    showTheme(theme);
    root.render(
      <React.StrictMode>
        <ClipboardWriteProvider value={writeClipboard}>
          <Gallery initialTheme={theme} />
        </ClipboardWriteProvider>
      </React.StrictMode>,
    );
  });
} else {
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <ClipboardWriteProvider value={writeClipboard}>
          <App />
        </ClipboardWriteProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
