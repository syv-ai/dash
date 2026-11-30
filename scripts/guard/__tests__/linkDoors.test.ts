import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { LINK_DOOR_OWNERS, linkDoorRule } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });
const doors = Object.keys(LINK_DOOR_OWNERS) as (keyof typeof LINK_DOOR_OWNERS)[];

/** Each link door's findings on a snippet, by door. */
function findings(code: string): Record<string, number> {
  const messages = linter.verify(
    code,
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      plugins: {
        links: {
          rules: Object.fromEntries(
            doors.map((door) => [door, builtinRules.get('no-restricted-syntax')!]),
          ),
        },
      },
      rules: Object.fromEntries(
        doors.map((door) => [`links/${door}`, ['error', linkDoorRule(door)]]),
      ),
    },
    'x.ts',
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return Object.fromEntries(
    doors
      .map((door) => [door, messages.filter((m) => m.ruleId === `links/${door}`).length])
      .filter(([, n]) => n),
  );
}

describe('the link doors', () => {
  it.each([
    ['void shell.openExternal(url);', 'open-external'],
    ['await electron.shell.openExternal(url);', 'open-external'],
    ["void shell['openExternal'](url);", 'open-external'],
    ['const { openExternal } = shell;', 'open-external'],
    ['const open = shell.openExternal;', 'open-external'],
    ['await shell.openPath(dir);', 'open-path'],
    ["const { openPath: o } = require('electron').shell;", 'open-path'],
    ["window.open(href, '_blank', 'noopener');", 'window-open'],
    ['globalThis.open(href);', 'window-open'],
    ["window['open'](href);", 'window-open'],
    ['const { open } = window;', 'window-open'],
  ])('flags %s', (code, door) => {
    expect(findings(code)).toEqual({ [door]: 1 });
  });

  it.each([
    "import { shell as s } from 'electron';",
    "const { shell: s } = require('electron');",
    'const { shell: s } = electron;',
  ])('flags Electron’s shell under another name: %s', (code) => {
    expect(findings(code)).toEqual({ 'open-external': 1, 'open-path': 1 });
  });

  it.each([
    'shell.showItemInFolder(path);',
    'await shell.trashItem(full);',
    'void openLink(url);',
    'await links.openWeb(url);',
    'deps.openExternal(verdict.url);',
    'const deps = { openExternal: (url) => url, openPath: (p) => p };',
    'menu.open();',
    'const open = await confirm(ask);',
    'editorTabs.open(key, readme);',
    "import { shell } from 'electron';",
    "const { shell } = require('electron');",
    'const { shell: { length } } = sizes;',
  ])('lets other calls through: %s', (code) => {
    expect(findings(code)).toEqual({});
  });
});
