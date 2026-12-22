import type { CommandPriority } from '@shared/commandPriority';

const HEADER =
  "# Written by Dash: Settings → Performance's command priority, read by each command.\n";

/**
 * How often a command may start its shell again: once does it, and a session
 * started from another's command adds one. Were `taskpolicy` ever to fork
 * rather than exec, the pid would never match and nothing else would stop it.
 */
const MAX_RELAUNCHES = 8;

/**
 * The file every Bash command of a task's session sources, for zsh and bash on
 * macOS. `nice` changes nothing there, and `taskpolicy` sets a QoS clamp only
 * on a program it launches, so a low command starts its own shell again under
 * the clamp, which its children inherit; a login shell again as one, or the
 * person's profile functions would be gone. The marker stops that second shell,
 * which sources the file too, from doing the same. It is the shell's pid, which
 * the exec keeps: an app opened from a command inherits the marker without the
 * clamp, and its own shells must not take it for theirs. Without `taskpolicy`,
 * or in a shell that can't say what it runs, the command goes on as it is; so
 * does one with a `DYLD_*` variable, which macOS strips from what `taskpolicy`
 * launches.
 *
 * A zsh's `login` option can't say it is a login shell: the snapshot of the
 * person's shell that Claude Code sources in a plain `zsh -c` sets it. The
 * flags it was started with can, so `ps` is asked. A login shell it doesn't
 * recognise (other flags, no `ps` in a sandbox) goes on without the profile's
 * functions; the other way round, the profile would run on every command,
 * print into its output and overwrite the task's variables.
 */
export function commandPriorityScript(priority: CommandPriority): string {
  if (priority === 'normal') return HEADER;
  return `${HEADER}if [ "\${DASH_CLAMPED-}" != "$$" ] && [ "\${DASH_CLAMP_DEPTH:-0}" -lt ${MAX_RELAUNCHES} ] && [ -x /usr/sbin/taskpolicy ]; then
  if [ -n "\${ZSH_EXECUTION_STRING-}" ] && [ -x "\${ZSH_ARGZERO-}" ] && [ -z "\${(j::)\${(@M)\${(@k)parameters}:#DYLD_*}}" ]; then
    export DASH_CLAMPED=$$ DASH_CLAMP_DEPTH=$((\${DASH_CLAMP_DEPTH:-0} + 1))
    case "$(/bin/ps -o args= -p $$ 2>/dev/null)" in
      "$ZSH_ARGZERO -c -l "* | "$ZSH_ARGZERO -l "* | "$ZSH_ARGZERO -lc "* | "$ZSH_ARGZERO -cl "*) set -- -l ;;
      *) set -- ;;
    esac
    exec /usr/sbin/taskpolicy -c utility "$ZSH_ARGZERO" "$@" -c "$ZSH_EXECUTION_STRING"
  elif [ -n "\${BASH_EXECUTION_STRING-}" ] && [ -x "\${BASH-}" ] && [ -z "\${!DYLD_*}" ]; then
    export DASH_CLAMPED=$$ DASH_CLAMP_DEPTH=$((\${DASH_CLAMP_DEPTH:-0} + 1))
    exec /usr/sbin/taskpolicy -c utility "$BASH" $(shopt -q login_shell && echo -l) -c "$BASH_EXECUTION_STRING"
  fi
fi
`;
}
