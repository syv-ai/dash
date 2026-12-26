import { app, protocol, type Session } from 'electron';
import { PAGE_SCHEME } from '@shared/htmlPages';
import { htmlPages } from '@main/services/editor';

/*
 * What an HTML preview's page could still reach with its scripts on, past its
 * own policy (`HtmlPages`) and its frame's sandbox (`RunningFrame`). Its frame
 * shares the window's session, so what isn't covered there is closed for the
 * whole window, which asks the network for nothing but Vite in a dev run and,
 * but on macOS, the spell checker's dictionaries. A page that floods Dash is
 * `PageGuard`'s.
 */

/** Nothing listens on the discard port, so what is sent through it goes nowhere. */
const NOWHERE = '127.0.0.1:9';

/**
 * Where Electron's spell checker downloads its dictionaries: redirector.gvt1.com,
 * which sends it on to another host of that domain. macOS has a checker of its own.
 */
const DICTIONARIES = process.platform === 'darwin' ? [] : ['https://*.gvt1.com:443'];

/** The pages' scheme. Electron takes schemes only before the app is ready. */
export function declarePageScheme(): void {
  // `standard`: each address is an origin, and so a process, of its own.
  // `secure`: the page has the APIs a browser keeps for https (crypto.subtle).
  protocol.registerSchemesAsPrivileged([
    { scheme: PAGE_SCHEME, privileges: { standard: true, secure: true } },
  ]);
  // A page's <link rel="dns-prefetch"> looks a name up whatever its policy or headers say.
  app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false');
}

/** Serve the pages on the window's session and close what they could reach; `devUrl` is Vite's in a dev run. */
export async function limitSession(session: Session, devUrl: string | null): Promise<void> {
  session.protocol.handle(PAGE_SCHEME, (request) => htmlPages.respond(request.url));
  // Without handlers Electron grants all of them, notifications to a sandboxed frame included.
  session.setPermissionRequestHandler((_page, _permission, answer, { isMainFrame }) =>
    answer(isMainFrame),
  );
  session.setPermissionCheckHandler((_page, _permission, _origin, { isMainFrame }) => isMainFrame);
  // No policy covers WebRTC (Electron 42 ignores the `webrtc` directive). The window
  // lets it use only what goes through the session's proxy (`window.ts`), and that
  // proxy is nobody. Two things stay open. It still looks up the host name of a TURN
  // server or a candidate, so a page can put a few words in a DNS question. And a TURN
  // server on a host let through below is connected to: Google's, for the
  // dictionaries. The page's policy keeps everything else of it off those hosts.
  await session.setProxy({
    mode: 'fixed_servers',
    proxyRules: NOWHERE,
    // Chromium leaves localhost out of any proxy unless told not to.
    proxyBypassRules: [
      '<-loopback>',
      ...DICTIONARIES,
      ...(devUrl ? [new URL(devUrl).host] : []),
    ].join(';'),
  });
}
