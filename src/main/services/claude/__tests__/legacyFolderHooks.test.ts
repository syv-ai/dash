import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { entryIsDashOwned, isDashOwnedHook, removeLegacyFolderHooks } from '../legacyFolderHooks';

// What counts as Dash's own in a folder's settings.local.json decides what the
// sweep deletes: a wrong yes removes a hook the person wrote.

describe('isDashOwnedHook', () => {
  it('recognises an explicitly tagged hook', () => {
    expect(isDashOwnedHook({ type: 'http', url: 'x', __dash: true })).toBe(true);
  });

  it('recognises an untagged hook by the loopback /hook/<endpoint> shape (brand-loss fallback)', () => {
    // Round-tripping through another tool can strip unknown fields. Without
    // this fallback, every refresh would append a fresh tagged entry while
    // the prior entry stayed unmatched — the file would accumulate duplicates.
    expect(isDashOwnedHook({ type: 'http', url: 'http://127.0.0.1:55123/hook/tool-start' })).toBe(
      true,
    );
  });

  it('recognises a stale-port URL from a prior Dash session', () => {
    // The matcher is port-agnostic — every Dash launch picks a new ephemeral
    // port, so prior-session URLs always have a dead port. They must still
    // be cleaned up or each restart adds another ECONNREFUSED-on-every-tool-
    // call set of hooks.
    expect(
      isDashOwnedHook({ type: 'http', url: 'http://127.0.0.1:53317/hook/tool-start?ptyId=abc' }),
    ).toBe(true);
  });

  it('recognises a curl-command hook targeting a Dash endpoint', () => {
    // Older Dash versions wrote some hooks as `command: curl ...` rather
    // than `type: http`. Those must still be recognized for cleanup.
    const command =
      'curl -s --connect-timeout 2 -X POST -H "Content-Type: application/json" ' +
      '-d @- http://127.0.0.1:58903/hook/post-tool-use-failure?ptyId=xyz || exit 0';
    expect(isDashOwnedHook({ type: 'command', command })).toBe(true);
  });

  it('recognises a brand-stripped command hook that reads the port from the port file ($P)', () => {
    const cmd =
      'P=$(cat "/Users/x/Library/Application Support/Dash/hook-port" 2>/dev/null) || exit 0; [ -n "$P" ] || exit 0; ' +
      "curl -s --max-time 2 -X POST -H 'Content-Type: application/json' " +
      '-d @- "http://127.0.0.1:$P/hook/busy?ptyId=abc" >/dev/null 2>&1; exit 0';
    expect(entryIsDashOwned({ matcher: '', hooks: [{ type: 'command', command: cmd }] })).toBe(
      true,
    );
  });

  it('recognises a brand-stripped command hook that reads the port from $DASH_HOOK_PORT', () => {
    // Current Dash writes hooks as guarded curl commands whose port is the
    // runtime env var, not a baked number: ".../127.0.0.1:$DASH_HOOK_PORT/hook/…".
    // The brand is the primary signal, but if a round-trip strips __dash the
    // structural fallback must still recognize the env-var port form — otherwise
    // these would survive as "user content" and accumulate across upgrades.
    const command =
      '[ -n "$DASH_HOOK_PORT" ] || exit 0; curl -s --max-time 2 -X POST -H \'Content-Type: application/json\' ' +
      '-d @- "http://127.0.0.1:$DASH_HOOK_PORT/hook/busy?ptyId=abc" >/dev/null 2>&1';
    expect(isDashOwnedHook({ type: 'command', command })).toBe(true);
  });

  it('recognises an untagged SessionStart base64-decode context hook (unix)', () => {
    // Dash injects task context via an `echo '<base64>' | base64 -D` hook
    // under SessionStart. Pre-brand versions wrote it without __dash; we
    // need to still recognize the structural shape so an upgrade doesn't
    // duplicate the context hook on every spawn.
    const macOS = "echo 'eyJob29rIjoidGVzdCJ9' | base64 -D";
    const linux = "echo 'eyJob29rIjoidGVzdCJ9' | base64 -d";
    expect(isDashOwnedHook({ type: 'command', command: macOS })).toBe(true);
    expect(isDashOwnedHook({ type: 'command', command: linux })).toBe(true);
  });

  it('recognises an untagged SessionStart base64-decode context hook (windows)', () => {
    const win =
      'powershell.exe -NoProfile -Command "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(\'eyJ4Ijp0cnVlfQ==\')))"';
    expect(isDashOwnedHook({ type: 'command', command: win })).toBe(true);
  });

  it('does not match a user command that incidentally mentions base64', () => {
    // The regex is anchored to the exact echo|base64 shape Dash writes, so
    // a user command that uses base64 differently is not stolen.
    expect(isDashOwnedHook({ type: 'command', command: 'cat file.txt | base64 -D > out' })).toBe(
      false,
    );
    expect(isDashOwnedHook({ type: 'command', command: 'echo "hello"' })).toBe(false);
  });

  it('does not match a user hook pointing at localhost on a non-/hook path', () => {
    expect(isDashOwnedHook({ type: 'http', url: 'http://127.0.0.1:9999/something' })).toBe(false);
  });

  it('does not match a user hook on /hook/ but with an unknown endpoint', () => {
    // If a user happened to author their own hook at /hook/something-else,
    // we must not steal it. The endpoint list is the discriminator.
    expect(isDashOwnedHook({ type: 'http', url: 'http://127.0.0.1:9999/hook/my-thing' })).toBe(
      false,
    );
  });

  it('does not match when the Dash URL appears as a substring inside a longer url field', () => {
    // The url-field check is anchored to the full string. A user hook
    // whose url field is a sentence that happens to contain a Dash URL
    // must not be classified as Dash-owned (otherwise their hook gets
    // silently deleted on the next merge).
    const url = 'http://other-server.example.com http://127.0.0.1:9999/hook/stop';
    expect(isDashOwnedHook({ type: 'http', url })).toBe(false);
  });

  it('matches a Dash URL with the typical ?ptyId= query string', () => {
    // The URL Dash actually writes — anchor allowing the query suffix.
    const url = 'http://127.0.0.1:55123/hook/tool-start?ptyId=abc-def';
    expect(isDashOwnedHook({ type: 'http', url })).toBe(true);
  });

  it('matches a mixed-case Dash URL (case-insensitive)', () => {
    // Regex carries the /i flag — pin the behavior so a future "tighten
    // the regex" cleanup can't silently change classification.
    const url = 'HTTP://127.0.0.1:55123/Hook/Tool-Start';
    expect(isDashOwnedHook({ type: 'http', url })).toBe(true);
  });

  it('matches a non-curl command that contains a Dash URL substring', () => {
    // Command strings legitimately wrap Dash URLs in larger invocations
    // (curl, but also node -e, wget, etc.) — substring match is required.
    const command = `node -e "fetch('http://127.0.0.1:9/hook/tool-start?ptyId=x')"`;
    expect(isDashOwnedHook({ type: 'command', command })).toBe(true);
  });

  it('treats command hooks without a Dash URL as user-owned', () => {
    expect(isDashOwnedHook({ type: 'command', command: 'echo hi' })).toBe(false);
  });

  it('returns false for null/non-object values', () => {
    expect(isDashOwnedHook(null)).toBe(false);
    expect(isDashOwnedHook(undefined)).toBe(false);
    expect(isDashOwnedHook('string')).toBe(false);
  });
});

describe('entryIsDashOwned', () => {
  it('returns true if any hook in the entry is Dash-owned', () => {
    const mixed = {
      matcher: '*',
      hooks: [
        { type: 'command', command: 'user-thing' },
        { type: 'http', url: 'x', __dash: true },
      ],
    };
    // Conservative: entries with a mix get treated as ours. Users shouldn't
    // splice their hooks into a Dash-owned entry; if they do, we'd rather
    // remove the whole entry on cleanup than leave a mystery tagged hook.
    expect(entryIsDashOwned(mixed)).toBe(true);
  });

  it('returns false for an entry containing only user hooks', () => {
    const userOnly = {
      matcher: '*',
      hooks: [{ type: 'command', command: 'echo hi' }],
    };
    expect(entryIsDashOwned(userOnly)).toBe(false);
  });

  it('returns false for malformed entries (no hooks array)', () => {
    expect(entryIsDashOwned({ matcher: '*' })).toBe(false);
    expect(entryIsDashOwned(null)).toBe(false);
  });
});

describe('removeLegacyFolderHooks', () => {
  let cwd: string;
  const file = () => path.join(cwd, '.claude', 'settings.local.json');
  const write = (settings: unknown) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(settings));
  };
  const dashHook = (endpoint: string) => ({
    type: 'command',
    command: `P=$(cat "/u/hook-port") || exit 0; curl -s -d @- "http://127.0.0.1:$P/hook/${endpoint}?ptyId=t1"; exit 0`,
    __dash: true,
  });

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-legacy-hooks-'));
  });
  afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

  it("takes Dash's hooks, statusLine and attribution out and keeps everything of the person's", () => {
    const own = { matcher: '', hooks: [{ type: 'command', command: 'echo mine' }] };
    write({
      permissions: { allow: ['Bash(ls:*)'] },
      enableAllProjectMcpServers: true,
      hooks: {
        Stop: [own, { matcher: '', hooks: [dashHook('stop')] }],
        PreToolUse: [{ matcher: '*', hooks: [dashHook('tool-start')] }],
      },
      statusLine: dashHook('context'),
      attribution: { commit: 'Co-Authored-By: Claude via Dash' },
    });
    removeLegacyFolderHooks(cwd);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({
      permissions: { allow: ['Bash(ls:*)'] },
      enableAllProjectMcpServers: true,
      hooks: { Stop: [own] },
    });
  });

  it('removes a file that held nothing else', () => {
    write({ hooks: { Stop: [{ matcher: '', hooks: [dashHook('stop')] }] } });
    removeLegacyFolderHooks(cwd);
    expect(fs.existsSync(file())).toBe(false);
  });

  it("leaves a file with nothing of Dash's byte for byte, the person's statusLine and attribution too", () => {
    const text =
      '{ "statusLine": {"type":"command","command":"my-status"},\n  "attribution": {"commit":"mine"} }';
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), text);
    removeLegacyFolderHooks(cwd);
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
  });

  it('leaves a file that does not parse, and a folder without one', () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{ not json');
    removeLegacyFolderHooks(cwd);
    expect(fs.readFileSync(file(), 'utf8')).toBe('{ not json');
    removeLegacyFolderHooks(path.join(cwd, 'nowhere'));
  });
});
