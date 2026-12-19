import { describe, expect, it } from 'vitest';
import { isRemoteControlCommand, typedLines } from '../typedLine';

/** Each chunk in turn, as xterm sends keystrokes: the lines they submit. */
const submit = (...chunks: string[]) => {
  let line = '';
  const lines: string[] = [];
  for (const chunk of chunks) {
    const next = typedLines(line, chunk);
    line = next.line;
    lines.push(...next.submitted);
  }
  return lines;
};

describe('typedLines', () => {
  it('submits the line typed key by key on Enter', () => {
    expect(submit('/', 'r', 'c', '\r')).toEqual(['/rc']);
  });

  it('takes a chunk holding the line and its Enter, and a bracketed paste', () => {
    expect(submit('/remote-control\r')).toEqual(['/remote-control']);
    expect(submit('\x1b[200~/rc\x1b[201~', '\r')).toEqual(['/rc']);
  });

  it('follows Backspace', () => {
    expect(submit('/rx', '\x7f', 'c', '\r')).toEqual(['/rc']);
  });

  it('drops the line at a key it cannot follow: an arrow, Ctrl+U', () => {
    expect(submit('/rc', '\x1b[D', '\r')).toEqual(['']);
    expect(submit('/rc', '\x15', '\r')).toEqual(['']);
  });
});

describe('isRemoteControlCommand', () => {
  it('is the command, its alias and either with arguments, nothing else', () => {
    expect(isRemoteControlCommand('/remote-control')).toBe(true);
    expect(isRemoteControlCommand(' /rc ')).toBe(true);
    expect(isRemoteControlCommand('/rc my-phone')).toBe(true);
    expect(isRemoteControlCommand('/rcx')).toBe(false);
    expect(isRemoteControlCommand('please run /rc')).toBe(false);
  });
});
