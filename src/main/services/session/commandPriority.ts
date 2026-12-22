import type { CommandPriority } from '@shared/commandPriority';

const HEADER =
  "# Written by Dash: Settings → Performance's command priority, read by each command.\n";

/**
 * The file every Bash command of a task's session sources, for zsh and bash on
 * macOS. `nice` changes nothing there, and `taskpolicy` sets a QoS clamp only
 * on a program it launches, so a low command starts its own shell again under
 * the clamp, which its children inherit. The marker stops that second shell,
 * which sources the file too, from doing the same. Without `taskpolicy`, or in
 * a shell that can't say what it runs, the command goes on as it is.
 */
export function commandPriorityScript(priority: CommandPriority): string {
  if (priority === 'normal') return HEADER;
  return `${HEADER}if [ -z "\${DASH_CLAMPED-}" ] && [ -x /usr/sbin/taskpolicy ]; then
  export DASH_CLAMPED=1
  if [ -n "\${ZSH_EXECUTION_STRING-}" ] && [ -x "\${ZSH_ARGZERO-}" ]; then
    exec /usr/sbin/taskpolicy -c utility "$ZSH_ARGZERO" -c "$ZSH_EXECUTION_STRING"
  elif [ -n "\${BASH_EXECUTION_STRING-}" ] && [ -x "\${BASH-}" ]; then
    exec /usr/sbin/taskpolicy -c utility "$BASH" -c "$BASH_EXECUTION_STRING"
  fi
fi
`;
}
