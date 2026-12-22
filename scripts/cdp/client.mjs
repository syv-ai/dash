// The CDP client smoke (scripts/smoke) and perf (scripts/perf) share: a
// session on a target, Dash's page target, an expression run in the page, and
// Browser.close. Node's built-in WebSocket and fetch.

/** How long a CDP call may go unanswered: a page that never settles a call, or a hung renderer, must not hang the run. */
const SEND_MS = 120_000;

/**
 * A CDP session on `url`: `send` resolves with the result or throws its error,
 * and throws if the socket closes or `SEND_MS` passes first; `on` hears events.
 */
export async function openSocket(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`could not open the CDP socket ${url}`));
  });
  let lastId = 0;
  const pending = new Map();
  const listeners = new Map();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id !== undefined) pending.get(data.id)?.(data);
    else listeners.get(data.method)?.(data.params);
  };
  // A crashed or closed target answers nothing more.
  socket.onclose = () => {
    for (const settle of pending.values()) settle({ error: { message: 'the CDP socket closed' } });
  };
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++lastId;
        const timer = setTimeout(
          () => settle({ error: { message: `no answer within ${SEND_MS / 1000}s` } }),
          SEND_MS,
        );
        function settle(data) {
          clearTimeout(timer);
          pending.delete(id);
          if (data.error) reject(new Error(`${method}: ${data.error.message}`));
          else resolve(data.result);
        }
        pending.set(id, settle);
        socket.send(JSON.stringify({ id, method, params }));
      }),
    on: (method, listener) => listeners.set(method, listener),
    close: () => socket.close(),
  };
}

/** The targets CDP lists on `port`. */
export async function targets(port) {
  try {
    return await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  } catch {
    throw new Error(`no CDP endpoint on port ${port}: start Dash with --remote-debugging-port`);
  }
}

/**
 * Whether `port` has a page that has committed and loaded a document at
 * `urlPrefix`: an instance's readiness. The target lists that URL as soon as
 * the navigation starts, while the window still holds its initial empty
 * document, and a script run there starts Electron 42's sandboxed preload
 * before it has its startup data ("Cannot destructure property
 * 'preloadScripts' of 'binding.startupData'"). The frame tree gives the
 * committed URL without running any script.
 */
export async function pageLoaded(port, urlPrefix) {
  const page = (await targets(port)).find((t) => t.type === 'page' && t.url.startsWith(urlPrefix));
  if (!page) return false;
  const session = await openSocket(page.webSocketDebuggerUrl);
  try {
    const { frameTree } = await session.send('Page.getFrameTree');
    if (!frameTree.frame.url.startsWith(urlPrefix)) return false;
    return (await evaluate(session, 'document.readyState')) === 'complete';
  } finally {
    session.close();
  }
}

/**
 * A session on the first page target `match` accepts, with its `url`; its
 * timers and rAF run as if the window were in front, wherever it is.
 */
export async function connect(port, match) {
  const page = (await targets(port)).find((t) => t.type === 'page' && match(t.url));
  if (!page) throw new Error(`no page target on port ${port}`);
  const session = await openSocket(page.webSocketDebuggerUrl);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await session.send('Page.setWebLifecycleState', { state: 'active' });
  return { ...session, url: page.url };
}

/** Evaluate `expression` in the page, awaited; its JSON-able value, or throws the page's exception. */
export async function evaluate(session, expression) {
  const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
    // V8's inspector holds the promise it awaits only weakly: a garbage collection
    // between that promise settling and the inspector's own callback (as when the
    // call's last act queues a re-render) answers "Promise was collected" for a
    // call that finished. Settling in a task of its own lets the callback run first.
    expression: `(async () => { try { return await (${expression}); } finally { await new Promise((r) => setTimeout(r)); } })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails)
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result?.value;
}

/** Send CDP's Browser.close to the browser target; false without CDP (not up yet, or gone). */
export async function browserClose(port) {
  try {
    const { webSocketDebuggerUrl } = await (
      await fetch(`http://127.0.0.1:${port}/json/version`)
    ).json();
    const browser = await openSocket(webSocketDebuggerUrl);
    browser.send('Browser.close').catch(() => {}); // Electron closes the socket as it exits
    return true;
  } catch {
    return false;
  }
}
