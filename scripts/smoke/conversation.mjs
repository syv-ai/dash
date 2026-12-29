// A session's conversation in place of its terminal: read from the transcript
// file, which the check writes as Claude Code would (the stub writes none). It
// opens at its end, follows what is added there, and an earlier stretch comes in
// above the lines being read without moving them. Then its dock, on the stub's
// conversationSession.mjs: a message goes out and leaves the box, what Claude Code
// asks shows in its place and is answered there, and a list is worked by its keys.
// Last the reply as it is written, which gives way to its line in the file.
// Leaves the setting off, as it was.

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONVERSATION_FLAG } from '../instance/fixture.mjs';
import { select } from './nav.mjs';

const MESSAGES = 150;
/** An attach, or a restart of the session before it. */
const ATTACH_MS = 15_000;
/** Long enough that the whole file is more than Dash reads at once. */
const FILLER = 'lorem ipsum '.repeat(600);

const line = (value) => `${JSON.stringify(value)}\n`;
const message = (n) =>
  line({
    uuid: `u${n}`,
    parentUuid: n ? `u${n - 1}` : null,
    type: 'assistant',
    message: { id: `m${n}`, content: [{ type: 'text', text: `Message ${n}. ${FILLER}` }] },
  });
const toolCall = (after) => [
  line({
    uuid: 'call',
    parentUuid: after,
    type: 'assistant',
    message: {
      id: 'mcall',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } }],
    },
  }),
  line({
    uuid: 'result',
    parentUuid: 'call',
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'all pass' }] },
  }),
];

/** The conversation as shown: its text's ends, whether it stands at its end, and where a message is. */
const shown = ({ until }, wanted) =>
  until((want) => {
    const pane = document.querySelector('[aria-label=Conversation]');
    if (!pane?.innerText.includes(want)) return null;
    return { atEnd: pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2 };
  }, wanted);

/** Take note, until the page ends, of each fade of the conversation as it starts: with how many rows, and whether at its end. */
const watchFades = () => {
  window.__fades = [];
  document.addEventListener('animationstart', ({ target, animationName }) => {
    if (animationName !== 'fadeIn' || target.ariaLabel !== 'Conversation') return;
    window.__fades.push({
      rows: target.querySelectorAll('[data-message-id]').length,
      atEnd: target.scrollHeight - target.scrollTop - target.clientHeight < 2,
    });
  });
};

/** Write a message in the box and press Enter there, as a person does; not sent, it stays there. */
async function say({ within, send }, text, { isSent = true } = {}) {
  const ready = await within(ATTACH_MS, () => {
    const box = document.querySelector(
      '[data-pane=agent] textarea[aria-label="Message to Claude"]',
    );
    box?.focus();
    return !!box;
  });
  if (!ready) return false;
  await send('Input.insertText', { text });
  if (!isSent) return true;
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
  return true;
}

/** Press the dock's button that says `label`, once it can be. */
const pressInDock = ({ within }, label) =>
  within(
    ATTACH_MS,
    (want) => {
      const buttons = [...document.querySelectorAll('[aria-label="Claude Code asks"] button')];
      // Its answers wait a moment before they can be picked, and keep focus meanwhile.
      const isOff = (b) => b.disabled || b.ariaDisabled === 'true';
      const button = buttons.find((b) => !isOff(b) && b.innerText.includes(want));
      button?.click();
      return !!button;
    },
    label,
  );

const boxIsEmpty = ({ within }) =>
  within(ATTACH_MS, () => {
    const box = document.querySelector('textarea[aria-label="Message to Claude"]');
    return !!box && box.value === '';
  });

const dockWords = () =>
  JSON.stringify(document.querySelector('[data-pane=agent]')?.innerText.slice(-400));

/**
 * The reply as it is written and the subagents that run, posted as the mod in a
 * session posts them, with what the task's settings gave its session.
 */
async function liveChecks(ctx, { plan, task, record }) {
  const { inPage, until, check } = ctx;
  const { env } = JSON.parse(
    readFileSync(join(plan.userData, 'task-settings', `${task.id}.json`), 'utf8'),
  );
  const isGiven = !!env.DASH_LIVE_TOKEN && !!env.CLAUDE_CODE_PLUGIN_DIRS;
  if (!check(isGiven, "a conversation's session is given Dash's mod")) return;
  const port = readFileSync(env.DASH_LIVE_PORT_FILE, 'utf8').trim();
  const block = { id: 1, kind: 'text', name: null, callId: null, row: null, from: 0, text: '' };
  const agent = {
    ...{ id: 'a1', name: null, type: 'Explore', description: 'Look around' },
    ...{ status: 'running', startedAt: Date.now(), tokens: 1500 },
  };
  let recorded = 0;
  const post = (part, agents = [], more = {}) =>
    fetch(`http://127.0.0.1:${port}/mod/live?ptyId=${env.DASH_LIVE_TASK}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.DASH_LIVE_TOKEN}` },
      body: JSON.stringify({
        blocks: [{ ...block, ...part }],
        agents,
        recorded: ++recorded,
        ...more,
      }),
    });
  /** How often the pane says `words`, once it does. */
  const times = (words) =>
    until(
      (want) => document.querySelector('[data-pane=agent]').innerText.split(want).length - 1,
      words,
    );
  await post({ text: 'Half a rep' }, [agent]);
  check((await times('Half a rep')) === 1, 'the reply shows as it is written');
  check((await times('1.5k tokens')) === 1, 'a subagent that runs shows under the box');
  await post({ from: 10, text: 'ly.', row: 'live' });
  check((await times('Half a reply.')) === 1, 'the reply grows, and its subagent has left');
  const mark = () => {
    const row = [...document.querySelectorAll('[data-row=claude]')].at(-1);
    row.dataset.mark = row.dataset.messageId;
  };
  await inPage(mark);
  record('live', 'Half a reply. Recorded.');
  await post({ from: 13, row: 'live' });
  await times('Recorded.');
  check((await times('Half a reply.')) === 1, 'once recorded it is there once');
  const isSame = await inPage(() => {
    const row = document.querySelector('[data-mark]');
    return !!row?.innerText.includes('Recorded.') && row.dataset.mark === row.dataset.messageId;
  });
  check(isSame, 'and in the element it was written in');

  const greet = { name: 'srv:greet (MCP)', description: 'Greets', source: 'mcp' };
  await post({ from: 13, row: 'live' }, [], { commands: [{ ...greet, argumentHint: null }] });
  await say(ctx, '/', { isSent: false });
  const rows = await until(() =>
    [...document.querySelectorAll('[role=option]')].map((row) => row.innerText.split('\n')[0]),
  );
  check(
    rows?.length === 1 && rows[0].startsWith('/srv:greet (MCP)'),
    `the / list is what the session said it has (${JSON.stringify(rows?.slice(0, 3))})`,
  );
}

/** A widget in a reply runs in its place, as high as it says, reaches nothing, and types nothing unasked. */
async function widgetChecks(ctx, record) {
  const { until, inPage, check } = ctx;
  const page = `<title>Smoke widget</title>
<div style="height:300px" id="p"><input id="i" oninput="p.style.height = 300 + 10 * i.value.length + 'px'"></div>
<script>
// Once typed in, it goes after the keyboard for a second whenever it loses it.
let tries = 0;
const takeIt = () => { if (i.value && !document.hasFocus() && tries > 0) { tries--; i.blur(); i.focus(); } };
addEventListener('blur', () => { tries = 100; takeIt(); });
setInterval(takeIt, 10);
dash.draft('unasked'); try { parent.document; p.style.height = '400px'; } catch {}</script>`;
  record('widget', `Try it:\n\n\`\`\`widget\n${page}\n\`\`\`\n\nAfter it.`, 'live');
  const height = await until(() => {
    const frame = document.querySelector('iframe[title="Smoke widget"]');
    return frame && frame.height !== '160' ? frame.height : null;
  });
  check(height === '300', `a widget is as high as its page, and can't reach Dash (${height} px)`);
  const { text } = await inPage(boxState);
  check(
    !text.includes('unasked'),
    `a widget nobody clicked puts nothing in the box (${JSON.stringify(text)})`,
  );
  await keptPageChecks(ctx);
}

/** What is typed in a widget's page is there after its task is left, and as it is opened large. */
async function keptPageChecks({ until, inPage, check, send }) {
  /** Clicks in its page; whether that gave it the keyboard. */
  const clickIn = async () => {
    const at = await until(async () => {
      const frame = document.querySelector('iframe[title="Smoke widget"]');
      if (!frame) return null;
      frame.scrollIntoView({ block: 'center' });
      // Still, or the click lands beside the field: its row may be easing in.
      const { top: before } = frame.getBoundingClientRect();
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (Math.abs(frame.getBoundingClientRect().top - before) >= 1) return null;
      // The same element later is the same page, still running.
      frame.dataset.smoke ??= 'typed in';
      const { left, top } = frame.getBoundingClientRect();
      return { x: left + 30, y: top + 12 };
    });
    if (!at) return null;
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    return until(() => document.activeElement?.title === 'Smoke widget');
  };
  /** Whether the page has the keyboard at any time in the second after, in which it goes after it. */
  const takesKeyboard = () =>
    inPage(async () => {
      let isTaken = false;
      for (let i = 0; i < 24; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        isTaken ||= document.activeElement?.tagName === 'IFRAME';
      }
      return isTaken;
    });
  if (!check(await clickIn(), 'a click in a widget gives it the keyboard')) return;
  await send('Input.insertText', { text: 'Kept' });
  /** The page's height tells how much is typed in it. */
  const isKept = (inDialog) =>
    until((wanted) => {
      const frame = document.querySelector('iframe[title="Smoke widget"][data-smoke]');
      return frame?.height === '340' && !!frame.closest('[role=dialog]') === wanted
        ? frame.checkVisibility({ visibilityProperty: true })
        : null;
    }, inDialog);
  check(await isKept(false), 'what is typed in a widget reaches its page');

  /** The ways out of a page that stays in sight. */
  const click = async (selector) => {
    const at = await inPage((wanted) => {
      const { left, top, height } = document.querySelector(wanted).getBoundingClientRect();
      return { x: left + 20, y: top + height / 2 };
    }, selector);
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  };
  const box = 'textarea[aria-label="Message to Claude"]';
  const ways = {
    'a click in the message box': () => click(box),
    'Dash giving the message box the keyboard': () =>
      inPage((wanted) => document.querySelector(wanted).focus(), box),
    Tab: async () => {
      const tab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...tab });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...tab });
    },
  };
  for (const [way, leave] of Object.entries(ways)) {
    await clickIn();
    await leave();
    check(!(await takesKeyboard()), `a widget in sight can't take the keyboard back after ${way}`);
  }

  const task = await inPage(async () => {
    const { useProjects } = window.__dashSmoke;
    const { activeProjectId, activeTaskId } = useProjects.getState();
    // At once, as a shortcut pressed in the page does: it asks for the keyboard as it is left.
    document.querySelector('textarea[aria-label="Message to Claude"]').focus();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    useProjects.getState().setActiveTask(null);
    for (let i = 0; i < 50 && document.querySelector('[aria-label=Conversation]'); i++)
      await wait(50);
    return [activeProjectId, activeTaskId];
  });
  check(
    !(await takesKeyboard()),
    "a widget's page can't take the keyboard back once its task was left",
  );
  await inPage((ids) => window.__dashSmoke.useProjects.getState().selectTask(...ids), task);
  check(await isKept(false), "a widget's page is as it was left after its task was left");

  const press = (label) =>
    inPage((want) => {
      const button = [...document.querySelectorAll('button')].findLast(
        (b) => (b.ariaLabel ?? b.innerText) === want && b.checkVisibility(),
      );
      button?.click();
    }, label);
  check(await clickIn(), 'and takes a click again');
  // As main tells of a chord pressed in the page: CDP's own keys never come by main.
  await inPage(() => {
    const key = { key: 'k', code: 'KeyK', altKey: false, shiftKey: false, repeat: false };
    const isMac = navigator.platform.startsWith('Mac');
    window.__dashBus.emit('app:frameKey', { ...key, metaKey: isMac, ctrlKey: !isMac });
  });
  const isPalette = await until(() => !!document.querySelector('[role=dialog] input'));
  check(
    isPalette && !(await takesKeyboard()),
    'a shortcut pressed in it opens the palette, and it leaves the palette the keyboard',
  );
  await inPage(() => {
    // The shortcut's keys are let go, and Escape closes the palette.
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }));
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
  await until(() => document.activeElement?.title === 'Smoke widget');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', text: 's' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's' });
  const isTyped = await until(
    () => document.querySelector('iframe[title="Smoke widget"]').height === '350',
  );
  check(isTyped, 'closed, what is typed goes on in the field it was in');
  const backspace = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...backspace });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...backspace });
  check(await isKept(false), 'and is taken away again');
  await clickIn();
  await press('Smoke widget');
  check(!(await takesKeyboard()), 'nor once it is folded');
  await press('Smoke widget');
  await press('Open large');
  check(await isKept(true), 'opened large it is the same page');
  await press('Close');
  check(await isKept(false), 'and so it is as that is closed');
}

/** The box's text, and how far the conversation is from its end. */
const boxState = () => {
  const pane = document.querySelector('[aria-label=Conversation]');
  return {
    text: document.querySelector('textarea[aria-label="Message to Claude"]')?.value,
    fromEnd: Math.round(pane.scrollHeight - pane.scrollTop - pane.clientHeight),
  };
};

/** A command's panel that loads shows once it has, its options are worked with the arrow keys, and it says what an answer did. */
async function settingChecks(ctx) {
  const { inPage, within, press, check } = ctx;
  await inPage(() => {
    window.__rawShown = 0;
    const seen = new MutationObserver(() => {
      if (document.querySelector('[aria-label="What Claude Code shows"]')) window.__rawShown++;
    });
    seen.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => seen.disconnect(), 5000);
  });
  await say(ctx, '/sharing');
  const isReady = await within(ATTACH_MS, () => {
    const [first, second] = document.querySelectorAll('[data-takes-keys] button');
    return !!first && first.ariaDisabled !== 'true' && document.activeElement === second;
  });
  const raw = await inPage(() => window.__rawShown);
  check(isReady && raw === 0, `a panel shows once it has loaded, on its choice (${raw} before)`);
  const says = (words) =>
    within(
      ATTACH_MS,
      (want) => document.querySelector('[aria-label="Claude Code asks"]')?.innerText.includes(want),
      words,
    );
  await press('Enter', 13, '\r');
  check(await says('the choice already'), 'it says that an answer changed nothing');
  await within(ATTACH_MS, () => document.activeElement?.ariaDisabled !== 'true');
  await press('ArrowUp', 38);
  await press('Enter', 13, '\r');
  check(await says('took that'), 'an arrow and Enter pick another, and it says so');
  await pressInDock(ctx, 'Close');
}

/** `/` and `@` list what they can name, keys complete it, and the conversation stays where it is meanwhile. */
async function completionChecks(ctx) {
  const { send, within, inPage, press, check } = ctx;
  const listed = (name) =>
    within(
      ATTACH_MS,
      (want) =>
        !!document.querySelector('[role=option][aria-selected=true]')?.innerText.startsWith(want),
      name,
    );
  // An earlier check left it scrolled up.
  await inPage(async () => {
    const pane = document.querySelector('[aria-label=Conversation]');
    pane.scrollTop = pane.scrollHeight;
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  await send('Input.insertText', { text: '/permis' });
  check(await listed('/permissions'), 'a / lists the commands it starts');
  const { fromEnd } = await inPage(boxState);
  check(fromEnd < 2, `typing leaves the conversation at its end (${fromEnd} px off)`);
  await press('Tab', 9);
  const { text } = await inPage(boxState);
  check(text === '/permissions ', `Tab completes it (${JSON.stringify(text)})`);
  for (let i = 0; i < text.length; i++) await press('Backspace', 8);
  await send('Input.insertText', { text: 'see @READM' });
  const files = await within(ATTACH_MS, () =>
    document.querySelector('[role=option]')?.innerText.startsWith('README.md'),
  );
  check(files, "an @ lists the folder's files");
  await press('Escape', 27);
  const closed = await within(ATTACH_MS, () => !document.querySelector('[role=option]'));
  const kept = (await inPage(boxState)).text;
  check(closed && kept === 'see @READM', 'Escape closes the list and keeps the text');
  for (let i = 0; i < kept.length; i++) await press('Backspace', 8);
  await send('Input.insertText', { text: '/permis' });
  await listed('/permissions');
  await press('Enter', 13);
  check(await boxIsEmpty(ctx), 'Enter runs the command highlighted in the / list');
}

/** Presses a key; `text` is what it types, which a button needs of Enter to be pressed by it. */
const presser =
  ({ send }) =>
  async (key, windowsVirtualKeyCode, text) => {
    const stroke = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      ...(text && { text }),
      ...stroke,
    });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...stroke });
  };

/** How far each part of the pane stands out past the messages' text, by its name. */
const overhang = () => {
  const text = document
    .querySelector('[aria-label=Conversation] [data-row=claude] .type-prose')
    .getBoundingClientRect();
  const parts = {
    box: 'textarea[aria-label="Message to Claude"]',
    panel: '[aria-label="Claude Code asks"]',
    printed: '[aria-label=Conversation] [data-row=output]',
  };
  return Object.fromEntries(
    Object.entries(parts).flatMap(([name, selector]) => {
      const found = document.querySelector(selector);
      const el = name === 'box' ? found?.closest('.border') : found;
      const { left, right } = el?.getBoundingClientRect() ?? {};
      return el ? [[name, [Math.round(text.left - left), Math.round(right - text.right)]]] : [];
    }),
  );
};

/** How far a box's edge stands out, as a message's highlight does (`message.tsx`): the words in both line up. */
const BOX_EDGE_PX = 12;

/** What stands under the conversation lines up with its text, whatever the pane's width. */
async function widthChecks({ send, inPage, check }, what) {
  for (const width of [1800, 1280, 900]) {
    const metrics = { width, height: 900, deviceScaleFactor: 1, mobile: false };
    await send('Emulation.setDeviceMetricsOverride', metrics);
    await inPage(() => new Promise((resolve) => setTimeout(resolve, 700)));
    const out = await inPage(overhang);
    const isInLine =
      what in out &&
      Object.entries(out).every(([name, sides]) =>
        sides.every((px) => px === (name === 'printed' ? 0 : BOX_EDGE_PX)),
      );
    check(isInLine, `at ${width} px the ${what} is in line with the text (${JSON.stringify(out)})`);
  }
  await send('Emulation.clearDeviceMetricsOverride');
}

/** Turn the mouse's wheel over the conversation, as a person does. */
async function wheel({ send, inPage }, deltaY) {
  const { x, y } = await inPage(() => {
    const r = document.querySelector('[aria-label=Conversation]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  await inPage(() => new Promise((resolve) => setTimeout(resolve, 300)));
}

/** Turned up, the conversation lets go of its end; turned down at the end it keeps hold; and the button goes back there. */
async function endChecks(ctx, write) {
  const { inPage, within, check } = ctx;
  /** How far from the end it comes to rest: a new row takes a moment to get its room, and the scroller to follow. */
  const restsFromEnd = async () => {
    await inPage(() => new Promise((resolve) => setTimeout(resolve, 300)));
    return (await inPage(boxState)).fromEnd;
  };
  const isAtEnd = async () => (await restsFromEnd()) < 2;
  await wheel(ctx, 60);
  await write('One more.');
  check(await isAtEnd(), 'turned down at its end, it still follows');
  await wheel(ctx, -200);
  const { fromEnd } = await inPage(boxState);
  await write('And another.');
  const after = await restsFromEnd();
  check(fromEnd > 50 && after > fromEnd, `turned up, it stays there (${fromEnd}, then ${after})`);
  await inPage(() => document.querySelector('[aria-label="Jump to the end"]').click());
  check(await isAtEnd(), 'the button goes back to the end');
  const focused = await within(
    ATTACH_MS,
    () => document.activeElement?.ariaLabel === 'Message to Claude',
  );
  check(focused, 'and leaves the keyboard in the message box');
}

async function dockChecks(given) {
  const ctx = { ...given, press: presser(given) };
  const { inPage, within, check } = ctx;
  if (!check(await say(ctx, 'hello there'), 'the message box stands under the conversation')) {
    return;
  }
  check(await boxIsEmpty(ctx), 'a message sent leaves the box');
  await completionChecks(ctx);
  await widthChecks(ctx, 'box');

  await say(ctx, 'please run the tests');
  const asked = await within(ATTACH_MS, () => {
    const panel = document.querySelector('[aria-label="Claude Code asks"]');
    return !!panel && panel.innerText.includes('npm test');
  });
  check(asked, 'what Claude Code asks shows in place of the box');
  await widthChecks(ctx, 'panel');
  check(await pressInDock(ctx, 'Yes'), 'its answer can be pressed');
  const back = await boxIsEmpty(ctx);
  const left = back ? '' : await inPage(dockWords);
  check(back, `once answered the box is back${left && ` (it shows ${left})`}`);

  await say(ctx, '/things');
  const isOn = (name) =>
    within(
      ATTACH_MS,
      (want) => {
        const row = document.querySelector('[aria-label="Claude Code asks"] [aria-current]');
        // It takes no key while its rows are off, which they are until the typing has stopped.
        const isReady = row && !row.disabled && row.ariaDisabled !== 'true';
        const hasKeys = document.activeElement?.ariaLabel === 'Keys for Claude Code';
        return isReady && hasKeys && row.innerText.startsWith(want);
      },
      name,
    );
  const opened = await isOn('first');
  await ctx.press('ArrowDown', 40);
  check(
    opened && (await isOn('second')),
    'a list is worked by its keys, which show where they are',
  );
  await pressInDock(ctx, 'Close');
  check(await boxIsEmpty(ctx), 'closed, the box is back');

  await settingChecks(ctx);
  check(await boxIsEmpty(ctx), 'the setting closed, the box is back');
}

export async function conversationChecks(ctx, plan) {
  const { inPage, until, check } = ctx;
  if (!plan) {
    console.log('      (the conversation check needs --fresh: no fixture plan here)');
    return;
  }
  const [task] = plan.tasks;
  const slug = task.path.replace(/[^a-zA-Z0-9]/g, '-');
  // Not the seeded session: an earlier check may have restarted the task on another job, listed after it.
  const listed = JSON.parse(execFileSync(plan.claudeBin, ['agents'], { encoding: 'utf8' }));
  const { sessionId } = listed.findLast(({ cwd }) => cwd === task.path);
  const file = join(plan.claudeConfig, 'projects', slug, `${sessionId}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Array.from({ length: MESSAGES }, (_, n) => message(n)).join(''));
  const show = (on) =>
    inPage((v) => window.__dashSmoke.useSettings.getState().setShowConversation(v), on);
  const flag = join(dirname(plan.claudeBin), CONVERSATION_FLAG);
  writeFileSync(flag, '');
  try {
    await select(ctx, `t:${task.id}`);
    await inPage(watchFades);
    await show(true);
    const last = `Message ${MESSAGES - 1}.`;
    const opened = await shown(ctx, last);
    if (!check(opened?.atEnd, `the conversation opens at its end (${JSON.stringify(opened)})`)) {
      return;
    }

    const [call, result] = toolCall(`u${MESSAGES - 1}`);
    appendFileSync(file, call + result);
    const followed = await until(() => {
      const pane = document.querySelector('[aria-label=Conversation]');
      const atEnd = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2;
      return pane.innerText.includes('npm test') && atEnd;
    });
    check(followed, 'it shows a call as the session writes it, and stays at its end');

    await wheel(ctx, -100);
    const kept = await inPage(async () => {
      const pane = document.querySelector('[aria-label=Conversation]');
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      // Not the very top, where the browser would treat it differently.
      pane.scrollTop = 5;
      await wait(100);
      const earlier = () =>
        [...pane.querySelectorAll('button')].find((b) => b.innerText === 'Show earlier messages');
      const row = earlier() && pane.querySelector('[data-message-id]');
      if (!row) return null;
      const top = () => Math.round(row.getBoundingClientRect().top);
      const before = { top: top(), height: pane.scrollHeight };
      earlier().click();
      for (let i = 0; i < 50 && pane.scrollHeight === before.height; i++) await wait(100);
      await wait(300);
      return { grew: pane.scrollHeight > before.height, moved: top() - before.top };
    });
    check(
      kept?.grew && Math.abs(kept.moved) < 2,
      `an earlier stretch leaves the lines being read in place (${JSON.stringify(kept)})`,
    );
    const fades = await inPage(() => window.__fades);
    check(
      fades.length === 1 && fades[0].rows > 0 && fades[0].atEnd,
      `it fades in once, with its rows there and at its end (${JSON.stringify(fades)})`,
    );
    await dockChecks(ctx);
    const record = (uuid, text, parentUuid = 'result') =>
      appendFileSync(
        file,
        line({
          ...{ uuid, parentUuid, type: 'assistant' },
          message: { id: `m${uuid}`, content: [{ type: 'text', text }] },
        }),
      );
    await liveChecks(ctx, { plan, task, record });
    await widgetChecks(ctx, record);
    let before = 'widget';
    await endChecks(ctx, async (text) => {
      const uuid = `after-${before}`;
      record(uuid, text, before);
      before = uuid;
      await shown(ctx, text);
    });
  } finally {
    await show(false);
    rmSync(file);
    rmSync(flag);
  }
  const off = await until(
    () =>
      !document.querySelector('[aria-label=Conversation]') && !!document.querySelector('.xterm'),
  );
  check(off, 'with the setting off the terminal has the pane to itself');
}
