import { describe, it, expect } from 'vitest';
import { checkMemoryFrontmatter } from '@main/claudeContract/agentFileSchemas';
import {
  countNewMemories,
  indexSize,
  parseMemoryFile,
  readFrontmatter,
  readIndex,
  toMemoryType,
  withoutIndexLinks,
} from '../memoryFiles';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';

describe('parseMemoryFile', () => {
  it('reads the current shape (type under metadata:)', () => {
    const md = [
      '---',
      'name: prefer-ci',
      'description: Run tests in CI, not locally',
      'metadata:',
      '  type: feedback',
      '---',
      '',
      'Body **here**.',
    ].join('\n');
    expect(parseMemoryFile(md)).toEqual({
      name: 'prefer-ci',
      description: 'Run tests in CI, not locally',
      type: 'feedback',
      body: '\nBody **here**.',
    });
  });

  it('reads the legacy shape (top-level type, quoted values, extra keys)', () => {
    const md = [
      '---',
      'name: "Keep fixes scoped"',
      "description: 'Scope = the active iteration'",
      'type: project',
      'originSessionId: 6eabdf28',
      '---',
      'Body',
    ].join('\n');
    const parsed = parseMemoryFile(md);
    expect(parsed.name).toBe('Keep fixes scoped');
    expect(parsed.description).toBe('Scope = the active iteration');
    expect(parsed.type).toBe('project');
    expect(parsed.body).toBe('Body');
  });

  it('treats a file without frontmatter as an untyped body', () => {
    expect(parseMemoryFile('# Just notes')).toEqual({
      name: '',
      description: '',
      type: 'other',
      body: '# Just notes',
    });
  });

  it('handles CRLF line endings', () => {
    const md = '---\r\nname: a\r\ntype: user\r\n---\r\nbody';
    expect(parseMemoryFile(md)).toMatchObject({ name: 'a', type: 'user', body: 'body' });
  });

  it('reads an unclosed frontmatter and a long line of spaces in linear time', () => {
    expectLinear(
      (n) => `---${'\n'.repeat(n)}x`,
      (md) => parseMemoryFile(md),
    );
    expectLinear(
      (n) => `---\nname:${' '.repeat(n)}a\rb\n---\n`,
      (md) => parseMemoryFile(md),
    );
  });

  it("reads YAML's doubled single quote", () => {
    expect(parseMemoryFile("---\nname: 'it''s fine'\n---\n").name).toBe("it's fine");
  });
});

describe('toMemoryType', () => {
  it('maps unknown or empty values to other', () => {
    expect(toMemoryType('reference')).toBe('reference');
    expect(toMemoryType('Feedback')).toBe('feedback');
    expect(toMemoryType('bogus')).toBe('other');
    expect(toMemoryType('')).toBe('other');
  });
});

describe('readIndex', () => {
  it('says which memories the index links, on a line of their own or a shared one', () => {
    const of = readIndex(
      ['- [A](a.md) — one', '- see [C](c.md) and [A](./a.md)', 'Prose about [D](d.md).', ''].join(
        '\n',
      ),
    );
    for (const file of ['a.md', 'c.md', 'd.md']) {
      expect(of(file)).toEqual({ inIndex: true, pastIndexLimit: false });
    }
    expect(of('missing.md')).toEqual({ inIndex: false, pastIndexLimit: false });
    expect(readIndex('')('a.md')).toEqual({ inIndex: false, pastIndexLimit: false });
  });

  it('cuts the index where Claude stops loading it: 200 lines or 25,000 characters of whole lines', () => {
    const lines = Array.from({ length: 250 }, (_, i) => `- [m${i}](m${i}.md)`);
    const long = readIndex(lines.join('\n'));
    expect(long('m199.md')).toEqual({ inIndex: true, pastIndexLimit: false });
    expect(long('m200.md')).toEqual({ inIndex: true, pastIndexLimit: true });

    // Twenty-six lines of 1000 characters with their break, more bytes than
    // that: Claude Code counts characters, so the 25th is the last whole one in.
    const wide = Array.from({ length: 26 }, (_, i) => `- [w${i}](w${i}.md) `.padEnd(999, 'é')).join(
      '\n',
    );
    const heavy = readIndex(wide);
    expect(heavy('w24.md').pastIndexLimit).toBe(false);
    expect(heavy('w25.md').pastIndexLimit).toBe(true);
  });

  it('counts only what loads: no frontmatter, no comment of its own lines, no blank ends', () => {
    const links = Array.from({ length: 200 }, (_, i) => `- [m${i}](m${i}.md)`);
    const dressed = ['---', 'name: x', '---', '', '<!-- kept', 'short -->', '', ...links, '', ''];
    expect(readIndex(dressed.join('\n'))('m199.md').pastIndexLimit).toBe(false);
    expect(indexSize(dressed.join('\n'))).toEqual(indexSize(links.join('\n')));
    expect(indexSize(links.join('\n')).lines).toBe(200);
  });

  it('takes a comment for one where Claude Code does, as its own text comes out', () => {
    // Each index, and what a session of 2.1.358 was sent of it.
    const sent: [index: string, loaded: string][] = [
      ['# T\n<!-- a --> tail\n- L', '# T\n tail\n- L'],
      ['# T\n<!-- a\nb --> tail\n- L', '# T\n tail\n- L'],
      ['# T\n<!-- a --><!-- b -->\n- L', '# T\n- L'],
      ['- L\n\n<!-- a\n- M\n\n- N', '- L\n\n<!-- a\n- M\n\n- N'],
      ['- L\n  <!-- c -->\n- M', '- L\n  <!-- c -->\n- M'],
      ['- L\n\n  <!-- c -->\n- M', '- L\n\n  <!-- c -->\n- M'],
      ['1. L\n   <!-- c -->\n2. M', '1. L\n   <!-- c -->\n2. M'],
      ['- L\n <!-- c -->\n- M', '- L\n- M'],
      ['- L\n\npara\n\n  <!-- c -->\n\n- M', '- L\n\npara\n\n- M'],
    ];
    for (const [index, loaded] of sent) {
      expect(indexSize(index), index).toEqual({
        lines: loaded.split('\n').length,
        chars: loaded.length,
      });
    }
    // What an open comment seems to hide is loaded, so its links count.
    expect(readIndex('<!-- a\n- [A](a.md)')('a.md').inIndex).toBe(true);
  });

  it('counts a comment inside a fenced block or a line, which loads as text', () => {
    const text = ['```', '<!-- a', 'b -->', '```', '- [A](a.md) <!-- in line -->'].join('\n');
    expect(indexSize(text)).toEqual({ lines: 5, chars: text.length });
    expect(indexSize('\n\n')).toEqual({ lines: 0, chars: 0 });
  });

  it('goes by the first line that links a memory: one in the loaded part is enough', () => {
    const filler = Array.from({ length: 200 }, (_, i) => `- note ${i}`);
    const of = readIndex(['- [A](a.md)', ...filler, '- [A](a.md) again', '- [B](b.md)'].join('\n'));
    expect(of('a.md').pastIndexLimit).toBe(false);
    expect(of('b.md').pastIndexLimit).toBe(true);
  });

  it('counts no link written in code: a fenced sample indexes nothing', () => {
    const fence = '```';
    const of = readIndex(
      ['# Memory', fence, '- [X](x.md) — sample', fence, '- [A](a.md)'].join('\n'),
    );
    expect(of('x.md').inIndex).toBe(false);
    expect(of('a.md').inIndex).toBe(true);
  });
});

describe('countNewMemories', () => {
  const files = [
    { name: 'old.md', mtimeMs: 100 },
    { name: 'edited.md', mtimeMs: 250 },
    { name: 'written.md', mtimeMs: 300 },
    { name: 'MEMORY.md', mtimeMs: 300 },
    { name: 'notes.txt', mtimeMs: 300 },
  ];

  it('counts the memories written or changed after the last look, not the index', () => {
    expect(countNewMemories(files, 200)).toBe(2);
  });

  it('counts a memory written at the moment of the last look as seen', () => {
    expect(countNewMemories(files, 300)).toBe(0);
  });

  it('counts nothing when the project was never seen', () => {
    expect(countNewMemories(files, null)).toBe(0);
  });
});

describe('readFrontmatter', () => {
  it('reads top-level text and one nested level, and splits off the body', () => {
    const md = [
      '---',
      'name: a',
      'metadata:',
      '  type: user',
      '  extra: "q"',
      'type: x',
      '---',
      'body',
    ];
    expect(readFrontmatter(md.join('\n'))).toEqual({
      frontmatter: { name: 'a', metadata: { type: 'user', extra: 'q' }, type: 'x' },
      body: 'body',
    });
  });

  it('is null without a frontmatter block', () => {
    expect(readFrontmatter('# notes')).toEqual({ frontmatter: null, body: '# notes' });
  });
});

describe('withoutIndexLinks', () => {
  it('drops the lines pointing at the file alone', () => {
    const index =
      '# Memory Index\n- [A](a.md) - one\n- [B](b.md) - two\n- [A, B](a.md) [b](b.md)\n';
    expect(withoutIndexLinks(index, 'a.md')).toBe(
      '# Memory Index\n- [B](b.md) - two\n- [A, B](a.md) [b](b.md)\n',
    );
  });

  it('leaves a link in code alone', () => {
    const index = 'See `[A](a.md)` for the shape\n';
    expect(withoutIndexLinks(index, 'a.md')).toBe(index);
  });
});

// The contract checks what this parser reads (claudeContract/agentFileSchemas).
const fm = (lines: string[]) =>
  readFrontmatter(['---', ...lines, '---', 'body'].join('\n')).frontmatter;

describe('checkMemoryFrontmatter', () => {
  it('accepts the documented shape, the nested type and extra keys', () => {
    const doc = ['name: a', 'description: b', 'type: feedback', 'modified: 2026-11-26T10:00:00Z'];
    expect(checkMemoryFrontmatter(fm(doc))).toEqual([]);
    expect(
      checkMemoryFrontmatter(fm(['name: a', 'description: b', 'metadata:', '  type: user'])),
    ).toEqual([]);
    expect(
      checkMemoryFrontmatter(
        fm(['name: a', 'description: b', 'type: project', 'originSessionId: x']),
      ),
    ).toEqual([]);
  });

  it('reports no frontmatter, a missing type, an unknown one and a missing name', () => {
    expect(checkMemoryFrontmatter(null)).toEqual([{ kind: 'missing-field', path: 'frontmatter' }]);
    expect(checkMemoryFrontmatter(fm(['name: a', 'description: b']))).toEqual([
      { kind: 'missing-field', path: 'type' },
    ]);
    expect(checkMemoryFrontmatter(fm(['name: a', 'description: b', 'type: lore']))).toEqual([
      { kind: 'unknown-enum-value', path: 'type', value: 'lore' },
    ]);
    expect(checkMemoryFrontmatter(fm(['description: b', 'type: user']))).toEqual([
      { kind: 'missing-field', path: 'name' },
    ]);
  });
});
