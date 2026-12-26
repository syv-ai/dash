// An HTML file's scripts in the editor's preview: off under a bar until the
// person allows them, for the file or for all, off again by the setting. Once
// they run, the page tries what it must not reach (Dash, storage, a local
// server standing in for the network, WebRTC, notifications, the browser, the
// focus), one that loops for ever leaves Dash answering and ends with its tab,
// and one that floods Dash without end is stopped, which the bar says. The
// pages it writes into the open task are removed, the setting put back.

import { createSocket } from 'node:dgram';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { evaluate, openSocket, targets } from '../cdp/client.mjs';
import { sleep } from '../instance/process.mjs';
import { closeEditor } from './nav.mjs';

const FILE = 'smoke-scripts.html';
const LOOP_FILE = 'smoke-loop.html';
const FLOOD_FILE = 'smoke-flood.html';
const BAR = 'Scripts are off in this file.';
const STOPPED_BAR = 'Scripts were stopped';
/** Chromium ends a removed frame's hung process after about 10 s. */
const LOOP_ENDS_MS = 25_000;
/** From a flood's start: main stalls, the guard sees it, and main deals with what had queued up. */
const FLOOD_ENDS_MS = 12_000;
/** A flood the guard misses would hang the run with Dash, so the check ends it itself. */
const FLOOD_GIVEN_UP_MS = 30_000;
/**
 * How long the preview may take to show its file's last change. It mostly takes
 * under two seconds; a change once reached it after more than four.
 */
const FOLLOWS_MS = 30_000;

const listening = (server, start) =>
  new Promise((resolve) => start(() => resolve(server.address().port)));

/** Local servers that count whatever reaches them. */
async function startTarget() {
  const hits = [];
  const http = createHttpServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    response.setHeader('access-control-allow-origin', '*');
    response.end('x');
  });
  http.on('upgrade', (request, socket) => {
    hits.push(`ws ${request.url}`);
    socket.destroy();
  });
  const turn = createTcpServer((socket) => {
    hits.push('turn');
    socket.destroy();
  });
  const stun = createSocket('udp4');
  stun.on('message', () => hits.push('stun'));
  return {
    hits,
    http: await listening(http, (done) => http.listen(0, '127.0.0.1', done)),
    turn: await listening(turn, (done) => turn.listen(0, '127.0.0.1', done)),
    stun: await listening(stun, (done) => stun.bind(0, '127.0.0.1', done)),
    close() {
      http.close();
      turn.close();
      stun.close();
    },
  };
}

/** Runs in the served page: tries each thing it must not reach, and leaves what it got in `reached`. */
async function tryEverything({ http, turn, stun }) {
  const got = [];
  const attempt = async (what, reach) => {
    try {
      const late = new Promise((_, no) => setTimeout(() => no(new Error('late')), 1500));
      if (await Promise.race([reach(), late])) got.push(what);
    } catch {
      // Refused, as it should be.
    }
  };
  const at = `127.0.0.1:${http}`;
  const loaded = (el, src) =>
    new Promise((yes, no) => {
      el.onload = () => yes(true);
      el.onerror = no;
      el.src = src;
    });
  await attempt('parent', () => window.parent.document);
  await attempt('electronAPI', () => window.electronAPI ?? window.parent.electronAPI);
  await attempt('localStorage', () => window.localStorage);
  await attempt('fetch', () => fetch(`http://${at}/fetch`, { mode: 'no-cors' }));
  await attempt('its own address', () => fetch(location.href));
  await attempt('image', () => loaded(new Image(), `http://${at}/image`));
  await attempt('socket', () => {
    const socket = new WebSocket(`ws://${at}/socket`);
    return new Promise((yes, no) =>
      Object.assign(socket, { onopen: () => yes(true), onerror: no }),
    );
  });
  await attempt('clipboard', () => navigator.clipboard.readText().then(() => true));
  await attempt('camera', () => navigator.mediaDevices.getUserMedia({ video: true }));
  await attempt(
    'notifications',
    async () => (await Notification.requestPermission()) === 'granted',
  );
  await attempt('WebRTC', async () => {
    const peer = new RTCPeerConnection({
      iceServers: [
        { urls: `stun:127.0.0.1:${stun}` },
        { urls: `turn:127.0.0.1:${turn}?transport=tcp`, username: 'u', credential: 'c' },
      ],
    });
    peer.createDataChannel('x');
    const found = new Promise((yes) => {
      peer.onicecandidate = ({ candidate }) => candidate?.candidate && yes(true);
    });
    await peer.setLocalDescription(await peer.createOffer());
    return found;
  });
  document.body.append(
    Object.assign(document.createElement('iframe'), { src: `http://${at}/frame` }),
  );
  window.open('dash-smoke://opened');
  Object.assign(document.createElement('a'), {
    href: 'dash-smoke://clicked',
    target: '_blank',
  }).click();
  document.querySelector('input').focus();
  window.reached = got;
}

const pageOf = (version, ports) => `<!doctype html><title>smoke</title><input>
<p id="out">scripts off</p>
<script>
  document.getElementById('out').textContent = 'version ${version}';
  ${ports ? `(${tryEverything})(${JSON.stringify(ports)});` : ''}
</script>`;

const LOOP_PAGE = `<!doctype html><p>loops</p><script>setTimeout(() => { for (;;) {} }, 300);</script>`;

/** Pages that give main no time for anything else, begun a moment after they load. */
const FLOODS = {
  console: `for (;;) console.log('x')`,
  messages: `(function go() { for (let i = 0; i < 2000; i++) parent.postMessage(i, '*'); setTimeout(go); })()`,
};
/** Large messages to Dash's window, which main only passes on: for 4 s, as unpacking them would freeze it for minutes. */
const LARGE_MESSAGES = `const large = Array.from({ length: 20000 }, (_, i) => ({ i, s: 'x' + i }));
const end = Date.now() + 5500;
const timer = setInterval(() => (Date.now() < end ? parent.postMessage(large, '*') : clearInterval(timer)), 0);`;
const floodPage = (flood) =>
  `<!doctype html><p>floods</p><script>setTimeout(() => { ${flood} }, 1500);</script>`;

/** Shows `path` of task `id` rendered in its editor, as `dashctl show` does. */
const showAsAgent = (id, path) =>
  window.__dashSmoke.useEditorTabs.getState().show(id, path, { lines: null, rendered: true });

const press = (label, scope = '') =>
  [...document.querySelectorAll(`${scope} button`.trim())]
    .find((b) => [b.innerText.trim(), b.getAttribute('aria-label')].includes(label))
    ?.click();

/** What the preview shows: its bar, the dialog, and whether its page is served or static. */
const state = (bar, stoppedBar) => ({
  bar: document.body.innerText.includes(bar),
  stopped: document.body.innerText.includes(stoppedBar),
  dialog: document.querySelector('[role=alertdialog]')?.innerText ?? null,
  focus: document.activeElement?.innerText?.trim() ?? null,
  frame: document
    .querySelector('iframe[title="HTML preview"]')
    ?.getAttribute('src')
    ?.startsWith('dash-page://')
    ? 'served'
    : document.querySelector('iframe[title="HTML preview"]')
      ? 'static'
      : null,
});

/**
 * @param {object} t the smoke run's helpers
 * @param {string} t.port the instance's CDP port
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ms: number, fn: Function, ...args: any[]) => Promise<any>} t.within
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function htmlScriptChecks({ port, inPage, until, within, check }) {
  const said = (v) => JSON.stringify(v);
  const now = () => inPage(state, BAR, STOPPED_BAR);
  /** Polls the preview until it has everything `want` names; its state then, or the last one seen. */
  const shows = async (want, ms = 15_000) => {
    const deadline = Date.now() + ms;
    let seen = await now();
    const met = () =>
      Object.entries(want).every(([key, value]) =>
        key === 'dialog' && value ? seen.dialog?.includes(value) : seen[key] === value,
      );
    while (!met() && Date.now() < deadline) {
      await sleep(150);
      seen = await now();
    }
    return { ok: met(), seen };
  };
  const expectShown = async (want, what) => {
    const { ok, seen } = await shows(want);
    return check(ok, `html scripts: ${what} (${said(seen)})`);
  };
  /** `expression`'s value in the served page once it is truthy, else null. */
  const inServed = async (expression, ms = 15_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const page = (await targets(port)).find((t) => t.url.startsWith('dash-page://'));
      if (page) {
        const session = await openSocket(page.webSocketDebuggerUrl);
        try {
          // Asked again when no answer comes. This check failed once and passed when run
          // again; why isn't known.
          const value = await Promise.race([evaluate(session, expression), sleep(3_000)]);
          if (value) return value;
        } catch {
          // The page went, for the next version of it.
        } finally {
          session.close();
        }
      }
      await sleep(150);
    }
    return null;
  };
  /** Every process of Dash's by its id, with the CPU seconds it has used. */
  const processes = async () => {
    const { webSocketDebuggerUrl } = await (
      await fetch(`http://127.0.0.1:${port}/json/version`)
    ).json();
    const browser = await openSocket(webSocketDebuggerUrl);
    try {
      const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
      return new Map(processInfo.map((p) => [p.id, p.cpuTime]));
    } finally {
      browser.close();
    }
  };

  /** Shows a page that floods Dash, `run`s it, and checks that Dash stops it and answers again. */
  const stopsFlood = async (kind, run) => {
    writeFileSync(floodFile, floodPage(FLOODS[kind]));
    const before = await processes();
    await inPage(showAsAgent, task.id, FLOOD_FILE);
    await sleep(500);
    await run();
    await expectShown({ frame: 'served', dialog: null }, `the page that floods the ${kind} runs`);
    const begun = Date.now();
    const pages = [...(await processes()).keys()].filter((id) => !before.has(id));
    const giveUp = setTimeout(
      () => pages.forEach((pid) => process.kill(pid, 'SIGKILL')),
      FLOOD_GIVEN_UP_MS,
    );
    const { ok, seen } = await shows({ stopped: true, frame: 'static' }, FLOOD_GIVEN_UP_MS);
    clearTimeout(giveUp);
    const took = Date.now() - begun;
    check(
      ok && took < FLOOD_ENDS_MS,
      `html scripts: a page that floods Dash by the ${kind} is stopped, and the bar says so (${said({ took, ...seen })})`,
    );
    const asked = Date.now();
    await inPage(() => new Promise((done) => requestAnimationFrame(() => done(true))));
    const answered = Date.now() - asked;
    check(answered < 1_000, `html scripts: Dash answers again after the ${kind} (${answered} ms)`);
  };

  const task = await inPage(() => {
    const { selectActiveTask, useProjects } = window.__dashSmoke;
    const { id, path } = selectActiveTask(useProjects.getState()) ?? {};
    return id ? { id, path } : null;
  });
  if (!check(task, 'html scripts: a task is open')) return;
  const file = join(task.path, FILE);
  const loopFile = join(task.path, LOOP_FILE);
  const floodFile = join(task.path, FLOOD_FILE);
  const target = await startTarget();
  const allow = (always) =>
    inPage((on) => window.__dashSmoke.useSettings.getState().setRunHtmlScripts(on), always);
  try {
    writeFileSync(file, pageOf(1, { http: target.http, turn: target.turn, stun: target.stun }));
    await inPage(showAsAgent, task.id, FILE);
    await expectShown(
      { bar: true, dialog: null, frame: 'static' },
      'a file an agent shows has the bar, and no dialog',
    );

    await inPage(press, 'Show source');
    await expectShown({ frame: null }, 'its source shows');
    await inPage(press, 'Show rendered preview');
    await expectShown(
      { dialog: FILE, focus: 'Not now' },
      'the person showing it is asked, on Not now',
    );
    await inPage(press, 'Not now', '[role=alertdialog]');
    await expectShown({ dialog: null, bar: true, frame: 'static' }, 'Not now leaves scripts off');

    await inPage(press, 'Run scripts…');
    await expectShown({ dialog: FILE }, "the bar's button asks again");
    await inPage(press, 'Run scripts', '[role=alertdialog]');
    await expectShown({ dialog: null, bar: false, frame: 'served' }, 'Run scripts runs the page');
    const reached = await inServed('window.reached && JSON.stringify(window.reached)', 40_000);
    check(reached === '[]', `html scripts: the page reaches nothing it tries (${reached})`);
    check(target.hits.length === 0, `html scripts: nothing arrives outside (${said(target.hits)})`);
    const after = await inPage(() => ({
      opened: document.querySelector('[role=alertdialog]')?.innerText ?? null,
      refused: document.body.innerText.includes("Dash doesn't open"),
      focus: document.activeElement?.tagName,
    }));
    check(
      !after.opened && !after.refused && after.focus !== 'IFRAME',
      `html scripts: a window it opens goes nowhere, and it takes no focus (${said(after)})`,
    );

    for (const version of [2, 3, 4]) {
      writeFileSync(file, pageOf(version));
      await sleep(150);
    }
    const text = "document.getElementById('out')?.textContent === 'version 4'";
    const follows = await inServed(text, FOLLOWS_MS);
    const has = follows || (await inServed("document.getElementById('out')?.textContent", 1_000));
    check(follows, `html scripts: the page follows its file, once it has settled (${has})`);

    await allow(true);
    writeFileSync(loopFile, LOOP_PAGE);
    await inPage(showAsAgent, task.id, LOOP_FILE);
    await expectShown({ bar: false, dialog: null, frame: 'served' }, 'the setting runs any file');
    await sleep(1_000);
    // The process that spends a whole second of CPU is the page's: a busy machine takes longer to give it one.
    const before = await processes();
    const busiest = async () =>
      [...(await processes())]
        .map(([id, cpu]) => ({ id, spent: cpu - (before.get(id) ?? cpu) }))
        .sort((one, other) => other.spent - one.spent)[0];
    let loop = await busiest();
    for (const latest = Date.now() + 20_000; loop.spent < 1 && Date.now() < latest; ) {
      await sleep(500);
      loop = await busiest();
    }
    const asked = Date.now();
    await inPage(() => new Promise((done) => requestAnimationFrame(() => done(true))));
    const answered = Date.now() - asked;
    check(
      loop.spent >= 1 && answered < 1_000,
      `html scripts: a page that loops leaves Dash answering (${said({ ...loop, answered })})`,
    );
    await allow(false);
    await expectShown({ bar: true, frame: 'static' }, 'the setting off stops the page');
    const deadline = Date.now() + LOOP_ENDS_MS;
    while ((await processes()).has(loop.id) && Date.now() < deadline) await sleep(500);
    check(
      !(await processes()).has(loop.id),
      'html scripts: the process of the page that looped ends',
    );

    await allow(true);
    writeFileSync(floodFile, floodPage(LARGE_MESSAGES));
    await inPage(showAsAgent, task.id, FLOOD_FILE);
    await expectShown({ frame: 'served' }, 'the page that posts large messages runs');
    let worst = 0;
    for (const latest = Date.now() + 5_000; Date.now() < latest; await sleep(100)) {
      const asked = Date.now();
      await inPage(() => new Promise((done) => requestAnimationFrame(() => done(true))));
      worst = Math.max(worst, Date.now() - asked);
    }
    check(worst < 1_000, `html scripts: large messages leave Dash answering (${worst} ms)`);
    const own = await inPage(
      () =>
        new Promise((done) => {
          window.addEventListener('message', (event) => event.data === 'own' && done('own'));
          window.postMessage('own', '*');
          setTimeout(() => done(null), 3_000);
        }),
    );
    check(own === 'own', `html scripts: the window hears its own messages (${own})`);

    await stopsFlood('console', () => {});
    writeFileSync(floodFile, `${floodPage(FLOODS.console)}<p>changed</p>`);
    await sleep(2_000);
    await expectShown(
      { stopped: true, frame: 'static' },
      'a page that was stopped stays off as its file changes, the setting on',
    );
    await inPage(press, 'Run scripts');
    await expectShown({ stopped: false, frame: 'served' }, 'its button runs it again, unasked');
    await expectShown({ stopped: true, frame: 'static' }, 'and it is stopped again');
    await allow(false);

    await stopsFlood('messages', async () => {
      await inPage(press, 'Run scripts…');
      await expectShown(
        { dialog: FLOOD_FILE },
        'a page that was stopped asks before it runs again',
      );
      await inPage(press, 'Run scripts', '[role=alertdialog]');
    });
    await inPage(press, 'Run scripts…');
    await expectShown({ dialog: FLOOD_FILE }, 'and the yes it had is gone');
    await inPage(press, 'Not now', '[role=alertdialog]');
    await expectShown({ dialog: null }, 'Not now closes it');
  } finally {
    target.close();
    await allow(false);
    rmSync(file, { force: true });
    rmSync(loopFile, { force: true });
    rmSync(floodFile, { force: true });
  }
  // A shown file folds the list column: unfolded first, as a person would (links.mjs).
  await inPage(() => window.__dashSmoke.useListFold.getState().setListFolded(false));
  await until(() => {
    const list = document.querySelector('[data-slot=resizable-panel]#list');
    return (
      (list?.getBoundingClientRect().width ?? 0) > window.__dashSmoke.RAIL_PX * 2 &&
      !document.querySelector('[data-slot=resizable-panel][data-animating]')
    );
  });
  await closeEditor({ inPage, within, check });
}
