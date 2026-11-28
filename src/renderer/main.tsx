import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/AppShell';
import './index.css';
import { boot, GALLERY_ORDER, startedModules } from './app/boot';
import { bus, installElectronApiStub, reportError, setToastPolicy, storage } from './platform';
import { toastPolicyFrom, useSettings } from './state/settings';
import { openFileLink } from '@renderer/features/editor';
import { setFileLinkOpener } from '@renderer/features/terminal';
import { ErrorBoundary } from '@renderer/ui';
import { resolveTerminalFontValue, DEFAULT_FONT_MONO_STACK } from '@renderer/features/terminal';

// `?gallery` shows the primitives gallery instead of the app (dev only: the
// branch is dead code in production builds, so the gallery isn't bundled).
const gallery = import.meta.env.DEV && new URLSearchParams(window.location.search).has('gallery');

// For the CDP smoke run: `__dashBus.counts()` shows the handlers per channel,
// `__dashBoot()` the modules that started.
if (import.meta.env.DEV) {
  window.__dashBus = bus;
  window.__dashBoot = startedModules;
}

// Boot before the first render, so it sees hydrated settings and live stores.
// The gallery runs in a plain browser with no preload bridge: it gets the stub
// first, and its own short order.
if (gallery) installElectronApiStub();
// Muted toasts never show, not even one raised during boot.
setToastPolicy(() => toastPolicyFrom(useSettings.getState()));
const stop = boot(gallery ? GALLERY_ORDER : undefined);
// A boot module is never hot-swapped (this file accepts no hot update, so a
// change to one reloads the page); this only guards against a second boot if
// that ever changes.
import.meta.hot?.dispose(stop);

// Apply the persisted terminal font before React renders so xterm reads the
// correct --terminal-font at construction. Without this, choosing a non-default
// font would flash the default stack on every launch.
const savedFontId = storage.zustand.getItem('terminalFontFamily') ?? 'system';
const resolvedFont = resolveTerminalFontValue(savedFontId);
if (resolvedFont !== DEFAULT_FONT_MONO_STACK) {
  document.documentElement.style.setProperty('--terminal-font', resolvedFont);
}

setFileLinkOpener(openFileLink);

declare global {
  interface Window {
    /** Dev only: the boot modules that started, in order, for the CDP smoke script. */
    __dashBoot?: () => readonly string[];
  }
}

// React 19 hands render errors here instead of logging them itself, so log
// as it would, then report. A boundary's catch (ui/ErrorBoundary: the root
// below, and one per area in App) reports here too, as `react-caught`.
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
  void import('./app/gallery/Gallery').then(({ Gallery }) =>
    root.render(
      <React.StrictMode>
        <Gallery />
      </React.StrictMode>,
    ),
  );
} else {
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
