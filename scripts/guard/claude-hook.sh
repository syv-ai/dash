#!/bin/sh
# Starts claude-hook.mjs with a real node binary (.claude/settings.json runs it).
# A hook runs under `sh -c` without the login shell's setup, where `node` may be
# missing or only an nvm shell function. A hook that fails any way other than
# exit 2 fails open without a word, so no node is reported as exit 2, which
# Claude Code shows to the agent.
# Order: $DASH_NODE, nvm's install of the .nvmrc version, node on PATH, the
# usual system locations.

case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac
here=$(CDPATH= cd -- "$here" && pwd)
root=$(CDPATH= cd -- "$here/../.." && pwd)

find_node() {
  if [ -n "$DASH_NODE" ] && [ -x "$DASH_NODE" ]; then
    echo "$DASH_NODE"
    return 0
  fi
  want=$(tr -d 'v \r\n' < "$root/.nvmrc" 2>/dev/null)
  versions="${NVM_DIR:-$HOME/.nvm}/versions/node"
  if [ -n "$want" ] && [ -d "$versions" ]; then
    found=
    for d in "$versions/v$want" "$versions/v$want".*; do
      [ -x "$d/bin/node" ] && found="$d/bin/node"
    done
    if [ -n "$found" ]; then
      echo "$found"
      return 0
    fi
  fi
  on_path=$(command -v node 2>/dev/null)
  if [ -n "$on_path" ] && [ -x "$on_path" ]; then
    echo "$on_path"
    return 0
  fi
  for p in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
    if [ -x "$p" ]; then
      echo "$p"
      return 0
    fi
  done
  return 1
}

if ! node_bin=$(find_node); then
  echo "Boundary hook: no node binary found (set DASH_NODE, or install the .nvmrc version with nvm), so the edit was not checked." >&2
  exit 2
fi
exec "$node_bin" "$here/claude-hook.mjs" "$@"
