import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';
import { RENDERER_RULES, WIDGET_ROLE_OWNERS } from '../selectors.mjs';

const linter = new Linter({ configType: 'flat' });

// The hand-made-control rules as eslint.config.mjs applies them: each with its
// own file scope, so an owner's exemption is judged by path.
const rules = Object.entries(RENDERER_RULES).filter(
  ([name]) => name.startsWith('role-') || name === 'click-target' || name === 'key-target',
);
const config: Linter.Config[] = [
  {
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: {
      guard: {
        rules: Object.fromEntries(
          rules.map(([name]) => [name, builtinRules.get('no-restricted-syntax')!]),
        ),
      },
    },
  },
  ...rules.map(([name, { rule, ignores }]) => ({
    files: ['src/renderer/**/*.tsx'],
    ignores,
    rules: { [`guard/${name}`]: ['error', rule] } as Linter.RulesRecord,
  })),
];

const FEATURE = 'src/renderer/features/x/View.tsx';

/** The messages the rules raise on a snippet in `file`. */
function findings(code: string, file = FEATURE): string[] {
  const messages = linter.verify(code, config, file);
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message);
}

const jsx = (element: string) => `export const X = () => ${element};`;

describe('guard/role-*', () => {
  it.each([
    ['<div role="button" />', 'Button'],
    ['<a role="button" />', 'Button'],
    ['<span role="checkbox" />', 'Checkbox'],
    ['<li role="option" />', 'SuggestionMenu'],
    ['<div role="treeitem" />', 'Tree'],
    ['<div role="tab" />', 'Tabs'],
    ['<div role="menuitem" />', 'DropdownMenu'],
    ['<span role="switch" />', 'Switch'],
  ])('flags %s, naming %s', (element, use) => {
    expect(findings(jsx(element))).toEqual([expect.stringContaining(use)]);
  });

  it.each([
    '<ListRow as="div" role="button" />',
    '<Card role="button" />',
    "<div role={open ? 'button' : undefined} />",
    "<div role={'link'} />",
    "<div role={kind ?? 'tab'} />",
    '<div role={`button`} />',
    "<div role={open ? `menuitem` : 'none'} />",
  ])('flags a widget role on a component or in an expression: %s', (element) => {
    expect(findings(jsx(element))).toHaveLength(1);
  });

  it.each([
    "const props = { role: 'button', tabIndex: 0 }; export const X = () => <div {...props} />;",
    "export const X = () => <div {...{ 'role': 'checkbox' }} />;",
    "const ROLE = 'option'; export const X = () => <li role={ROLE} />;",
  ])('flags a widget role kept on an object or in a constant: %s', (code) => {
    expect(findings(code)).toHaveLength(1);
  });

  it("lets a role compared, not given, through: role={x === 'button' ? 'img' : undefined}", () => {
    expect(findings(jsx("<span role={x === 'button' ? 'img' : undefined} />"))).toEqual([]);
  });

  it.each(
    Object.entries(WIDGET_ROLE_OWNERS).flatMap(([, { roles, file }]) =>
      file ? roles.map((role) => [role, file] as const) : [],
    ),
  )('lets role="%s" through in its owner, %s', (role, file) => {
    expect(findings(jsx(`<div role="${role}" />`), file)).toEqual([]);
  });

  it('flags an owned role outside its owner', () => {
    expect(findings(jsx('<div role="treeitem" />'), WIDGET_ROLE_OWNERS.listbox.file!)).toHaveLength(
      1,
    );
  });

  it.each([
    '<div role="status" />',
    '<span role="img" aria-label="Favourite" />',
    '<div role="list" />',
    '<div role="listitem" />',
    '<Meter role="progressbar" />',
    "<div role={kind === 'error' ? 'alert' : undefined} />",
    '<Button aria-label="Open" />',
  ])('lets a role that is no widget through: %s', (element) => {
    expect(findings(jsx(element))).toEqual([]);
  });
});

describe('guard/click-target', () => {
  it.each([
    '<div onClick={go} />',
    '<span onMouseDown={go} />',
    '<li onPointerDown={go} />',
    '<tr onClick={go} />',
    '<label onClick={go} />',
    '<svg onClick={go} />',
    '<div onContextMenu={menu} />',
    '<Button asChild><div>Go</div></Button>',
    '<PopoverTrigger asChild><span>Open</span></PopoverTrigger>',
    '<Button asChild><Card>Open</Card></Button>',
    '<DropdownMenuTrigger asChild>{open && <div>Open</div>}</DropdownMenuTrigger>',
    '<Button asChild>{wide ? <Badge>Go</Badge> : <IconButton title="Go" />}</Button>',
  ])('flags a press on a non-control: %s', (element) => {
    expect(findings(jsx(element))).toEqual([expect.stringContaining('Button')]);
  });

  it.each([
    '<Button onClick={go} />',
    '<ListRow onClick={go} />',
    '<div onKeyDown={keys} />',
    '<div onDoubleClick={edit} />',
    '<div onMouseEnter={hover} onMouseLeave={leave} />',
    '<div className="contents" onDoubleClick={(e) => e.stopPropagation()} />',
    '<div onAuxClick={closeTab} />',
    '<div onPointerDownCapture={focusGroup} />',
    '<Button asChild><a href="#">Docs</a></Button>',
    '<ContextMenuTrigger asChild><div>Region</div></ContextMenuTrigger>',
    '<DropdownMenuTrigger asChild><IconButton title="More" /></DropdownMenuTrigger>',
    '<Button asChild><TextLink href="#">Docs</TextLink></Button>',
    '<SelectPrimitive.Trigger asChild><SelectTrigger /></SelectPrimitive.Trigger>',
    '<PopoverTrigger asChild>{children}</PopoverTrigger>',
    '<PopoverAnchor asChild><div /></PopoverAnchor>',
  ])('lets a control, keys on a container, and an accelerator through: %s', (element) => {
    expect(findings(jsx(element))).toEqual([]);
  });

  it.each(Object.values(WIDGET_ROLE_OWNERS).flatMap(({ file }) => (file ? [file] : [])))(
    "lets a press and keys on its items through in a widget's owner, %s",
    (file) => {
      expect(findings(jsx('<div onPointerDown={pick} />'), file)).toEqual([]);
      expect(findings(jsx('<div tabIndex={-1} onKeyDown={keys} />'), file)).toEqual([]);
    },
  );
});

describe('guard/key-target', () => {
  it.each(['<div tabIndex={0} onKeyDown={keys} />', '<span tabIndex={-1} onKeyUp={keys} />'])(
    'flags keys on a non-control made focusable by hand: %s',
    (element) => {
      expect(findings(jsx(element))).toHaveLength(1);
    },
  );

  it.each([
    '<div onKeyDown={keys} />',
    '<span tabIndex={0} role="img" aria-label="3 tokens" />',
    '<Tab tabIndex={0} onKeyDown={keys} />',
  ])('lets a key container and a focusable mark through: %s', (element) => {
    expect(findings(jsx(element))).toEqual([]);
  });
});
