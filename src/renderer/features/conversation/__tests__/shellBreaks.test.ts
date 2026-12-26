import { describe, expect, it } from 'vitest';
import { breakCommands } from '../shellBreaks';

const stays = (command: string) => expect(breakCommands(command)).toBe(command);

describe('breakCommands', () => {
  it('starts a line after each && and ; that joins two commands', () => {
    expect(breakCommands('cd app && pnpm i --silent;  pnpm test || echo no | cat')).toBe(
      'cd app &&\npnpm i --silent;\npnpm test || echo no | cat',
    );
    expect(breakCommands('a 2>&1 && b &> log; c')).toBe('a 2>&1 &&\nb &> log;\nc');
  });

  it('adds nothing where a line, or the command, ends anyway', () => {
    stays('a &&\n  b;\nc;');
    stays('a && \\\n  b');
    stays('a; # then b; c');
    stays('# a && b\nc');
  });

  it('leaves quotes, escapes and substitutions whole', () => {
    stays(`echo "a && b; \\"c; d\\"" 'e; f' $'it\\'s; g'`);
    stays('find . -exec rm {} \\;');
    stays('echo $(cd a && ls; pwd) `b; c` ${d:-e;f} "$(g "h;i"; j)"');
    stays('(cd a && b); ');
    stays('[[ -f a && -f b ]]');
    stays('(( a = 1, b && c ))');
  });

  it('leaves compound commands whole, and breaks after them', () => {
    expect(breakCommands('for f in *; do if a; then b; fi; done; echo done')).toBe(
      'for f in *; do if a; then b; fi; done;\necho done',
    );
    expect(breakCommands('while read l; do echo $l; done < f && b')).toBe(
      'while read l; do echo $l; done < f &&\nb',
    );
    expect(breakCommands('case $x in a) b;; *) c; d;; esac; e')).toBe(
      'case $x in a) b;; *) c; d;; esac;\ne',
    );
    expect(breakCommands('f() { a; b; }; f')).toBe('f() { a; b; };\nf');
  });

  it('knows a keyword from a word', () => {
    expect(breakCommands('echo if; grep for x; b')).toBe('echo if;\ngrep for x;\nb');
  });

  it("leaves a heredoc's line and body, and goes on after it", () => {
    const heredoc = "cat <<'EOF' > a && b\nit's; c && d\nEOF\n";
    expect(breakCommands(`${heredoc}e; f`)).toBe(`${heredoc}e;\nf`);
    stays('cat <<-END\n\ta; b\n\tEND');
    expect(breakCommands('cat <<< "a;b"; c')).toBe('cat <<< "a;b";\nc');
    const commit = `git commit -m "$(cat <<'EOF'\nDon't break; (this\nEOF\n)"`;
    expect(breakCommands(`git add . && ${commit} && git push`)).toBe(
      `git add . &&\n${commit} &&\ngit push`,
    );
  });

  it('ends on a command cut off anywhere', () => {
    const command = `a "b $(c 'd' <<E\nx\nE\n) \${e}" && for i in 1; do f; done; \\`;
    for (let end = 0; end <= command.length; end++) {
      const broken = breakCommands(command.slice(0, end));
      expect(broken.replace(/\s/g, '')).toBe(command.slice(0, end).replace(/\s/g, ''));
    }
  });
});
