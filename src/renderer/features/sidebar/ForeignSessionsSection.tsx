import { useMemo, useState } from 'react';
import { MoreHorizontal, Plug, Square, Trash2, Import } from 'lucide-react';
import type { Project } from '@shared/types';
import { jobKey, type SupervisorSession } from '@shared/supervisor';
import { selectAllTasks, useProjects } from '@renderer/state/projects';
import { useShallow } from 'zustand/react/shallow';
import { age } from '@shared/time';
import { IconButton, ListRow, StatusDot, type AgentState } from '@renderer/ui/components';
import {
  Tooltip,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/ui/primitives';
import { selectTask, stateLabel } from '@renderer/features/tasks';
import { SessionAttachModal } from '@renderer/features/tasks/views';
import { foreignSessionsFor, taskOwnership } from './foreignSessions';
import { Disclosure } from './Disclosure';
import { useSessions } from './sessions';
import { basename } from '@shared/paths';

/** A session's state as a task dot, in the tasks' words. */
function sessionDot(s: SupervisorSession): { state: AgentState; label: string } {
  const state = sessionState(s);
  return { state, label: stateLabel(state, state === 'needs' ? s.waitingFor : undefined) };
}

function sessionState(s: SupervisorSession): AgentState {
  if (s.state === 'failed') return 'fail';
  if (s.state === 'stopped' || s.pid === undefined) return 'asleep';
  if (s.status === 'busy') return 'work';
  if (s.status === 'waiting') return 'needs';
  return 'idle';
}

/**
 * Collapsed "Other sessions" group under a project: supervisor sessions inside
 * the project that no Dash task owns. Background sessions can be attached,
 * stopped, removed or adopted; interactive ones (no job id) show state only.
 */
export function ForeignSessionsSection({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const [attachRow, setAttachRow] = useState<SupervisorSession | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const sessions = useSessions((s) => s.sessions);
  const stopSession = useSessions((s) => s.stop);
  const removeSession = useSessions((s) => s.remove);
  const adoptSession = useSessions((s) => s.adopt);
  const allTasks = useProjects(useShallow(selectAllTasks));
  const owned = useMemo(() => taskOwnership(allTasks), [allTasks]);

  const rows = foreignSessionsFor(project, sessions, owned);
  if (rows.length === 0) return null;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      <Disclosure label={`Other sessions (${rows.length})`} open={open} onOpenChange={setOpen}>
        {rows.map((row) => {
          const dot = sessionDot(row);
          const job = row.id ? { home: row.home, jobId: row.id } : null;
          const key = job ? jobKey(job) : (row.sessionId ?? `${row.cwd}:${row.startedAt}`);
          const label = row.name || basename(row.cwd) || 'session';
          const isBusy = busyKey === key;
          const meta = `${row.id ? row.id : 'interactive'}${
            row.startedAt ? ` · ${age(row.startedAt, Date.now())}` : ''
          }`;
          return (
            <div key={key} className="group/foreign">
              <ListRow
                as="div"
                size="sm"
                dimmed
                leading={<StatusDot state={dot.state} label={dot.label} />}
                trailing={
                  <>
                    <span className="text-xs group-hover/foreign:hidden">{meta}</span>
                    {job && (
                      <span className="hidden items-center gap-0.5 group-hover/foreign:flex">
                        <IconButton
                          size="sm"
                          title="Attach"
                          disabled={isBusy}
                          onClick={() => setAttachRow(row)}
                        >
                          <Plug size={13} strokeWidth={1.8} />
                        </IconButton>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild disabled={isBusy}>
                            <IconButton size="sm" title="Session actions" disabled={isBusy}>
                              <MoreHorizontal size={13} strokeWidth={1.8} />
                            </IconButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() =>
                                void run(key, async () => {
                                  const task = await adoptSession(project.id, job);
                                  if (task) selectTask(project.id, task.id);
                                })
                              }
                            >
                              <Import size={13} strokeWidth={1.8} />
                              Adopt as task
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => void run(key, () => stopSession(job))}
                            >
                              <Square size={13} strokeWidth={1.8} />
                              Stop
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => void run(key, () => removeSession(job))}
                            >
                              <Trash2 size={13} strokeWidth={1.8} />
                              Remove
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </span>
                    )}
                  </>
                }
              >
                <Tooltip content={row.cwd}>
                  <span>{label}</span>
                </Tooltip>
              </ListRow>
            </div>
          );
        })}
      </Disclosure>

      {attachRow?.id && (
        <SessionAttachModal
          session={{ ...attachRow, id: attachRow.id }}
          onClose={() => setAttachRow(null)}
        />
      )}
    </>
  );
}
