// CDP for the perf commands: the renderer's page target, main's inspector
// (perf:up --inspect), the page scripts in ./page, a trace and a CPU profile.
// The page runs only those fixed files, with JSON arguments: no command takes
// code to evaluate. Node's built-in WebSocket and fetch.

import { readFileSync } from 'node:fs';

/** A CDP session on `url`: `send` resolves with the result or throws its error; `on` hears events. */
async function openSocket(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`could not open ${url}`));
  });
  let lastId = 0;
  const pending = new Map();
  const listeners = new Map();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id !== undefined) {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    } else listeners.get(data.method)?.(data.params);
  };
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++lastId;
        pending.set(id, (data) =>
          data.error ? reject(new Error(`${method}: ${data.error.message}`)) : resolve(data.result),
        );
        socket.send(JSON.stringify({ id, method, params }));
      }),
    on: (method, listener) => listeners.set(method, listener),
    close: () => socket.close(),
  };
}

const targets = async (port) => {
  try {
    return await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  } catch {
    throw new Error(`nothing answers CDP on port ${port}: is the instance up?`);
  }
};

/** The instance's renderer, its timers and rAF running as if the window were in front. */
export async function connectRenderer(state) {
  const page = (await targets(state.cdpPort)).find(
    (t) => t.type === 'page' && t.url.startsWith(state.devUrl),
  );
  if (!page) throw new Error(`no page at ${state.devUrl} on CDP port ${state.cdpPort}`);
  const session = await openSocket(page.webSocketDebuggerUrl);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await session.send('Page.setWebLifecycleState', { state: 'active' });
  return session;
}

/** Main's inspector: only on an instance started with `perf:up --inspect`. */
export async function connectMain(state) {
  if (!state.inspectPort) throw new Error('main has no inspector: restart with perf:up --inspect');
  const [target] = await targets(state.inspectPort);
  return openSocket(target.webSocketDebuggerUrl);
}

/**
 * Run ./page/<name>.js, which declares `async function run(args)`, in the page
 * with JSON-able `args`, and return its JSON-able result.
 */
export async function runPage(session, name, args = null) {
  const source = readFileSync(new URL(`./page/${name}.js`, import.meta.url), 'utf8');
  const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
    expression: `(() => {\n${source}\nreturn run(${JSON.stringify(args)});\n})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(
      `page/${name}.js: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`,
    );
  }
  return result.value;
}

/** Trace `categories` across the app's processes while `drive` runs; resolves with the events. */
export async function recordTrace(session, categories, drive) {
  const events = [];
  let complete;
  const completed = new Promise((resolve) => (complete = resolve));
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  session.on('Tracing.tracingComplete', complete);
  await session.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: { recordMode: 'recordContinuously', includedCategories: categories },
  });
  await drive();
  await session.send('Tracing.end');
  await completed;
  return events;
}

/** A sampled CPU profile of `session`'s process (renderer or main) while `drive` runs. */
export async function recordProfile(session, drive, intervalUs = 200) {
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: intervalUs });
  await session.send('Profiler.start');
  await drive();
  return (await session.send('Profiler.stop')).profile;
}
