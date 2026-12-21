import type { CSSProperties } from 'react';
import { CircleDot, GitPullRequestArrow } from 'lucide-react';
import { cn } from '@renderer/lib';

/** A task row's dot and name bar, at the scene's scale of the sidebar's rows. */
type TaskRow = { y: number; name: number; dot?: string };
type Group = { x: number; name: number; tasks: TaskRow[] };

/** Two projects side by side, each its name over two tasks; the second task
 *  of each is the one the orchestrator reaches, so its line comes up from
 *  below and crosses no row. */
const GROUPS: Group[] = [
  {
    x: 104,
    name: 58,
    tasks: [
      { y: 50, name: 96 },
      { y: 74, name: 72, dot: 'scene-dot-first' },
    ],
  },
  {
    x: 344,
    name: 70,
    tasks: [
      { y: 50, name: 104 },
      { y: 74, name: 84, dot: 'scene-dot-second' },
    ],
  },
];
const HEADER_Y = 24;
/** A task's dot sits in from its project's name, as the sidebar indents it. */
const DOT_IN = 14;
const NAME_IN = 26;
const ORCHESTRATOR = { x: 272, y: 128, name: 80 };

const first = GROUPS[0]!;
const second = GROUPS[1]!;
const firstTask = first.tasks[1]!;
const secondTask = second.tasks[1]!;
/** The linked issue and the PR sit after the first task's name, their room kept throughout. */
const CHIP_X = first.x + NAME_IN + firstTask.name + 8;
const PR_X = CHIP_X + 46;

/** A line from the orchestrator's dot up to a task's, leaving and arriving upright. */
function reach(toX: number, toY: number): string {
  const fromX = ORCHESTRATOR.x + 4;
  const fromY = ORCHESTRATOR.y - 7;
  const bend = (fromY + toY) / 2;
  return `M ${fromX} ${fromY} C ${fromX} ${bend}, ${toX} ${bend}, ${toX} ${toY + 6}`;
}

/**
 * The orchestrator at the sidebar's foot reaching up to a task in each of two
 * projects (0.32.0): each starts working; the first gets its linked issue,
 * finishes and shows its PR; the lines fade, it rests and begins again.
 */
export function OrchestratorScene() {
  return (
    <svg viewBox="0 0 640 156" aria-hidden="true" className="scene-steer block h-auto w-full">
      <path
        className="scene-line scene-line-first"
        pathLength={1}
        d={reach(first.x + DOT_IN, firstTask.y)}
      />
      <path
        className="scene-line scene-line-second"
        pathLength={1}
        d={reach(second.x + DOT_IN, secondTask.y)}
      />
      {GROUPS.map((group, g) => (
        <g key={group.x}>
          <g className="scene-row" style={{ '--i': g * 3 } as CSSProperties}>
            <rect
              className="scene-glyph"
              x={group.x}
              y={HEADER_Y - 5}
              width={10}
              height={10}
              rx={3}
            />
            <rect
              className="scene-bar"
              x={group.x + 18}
              y={HEADER_Y - 3}
              width={group.name}
              height={6}
              rx={3}
            />
          </g>
          {group.tasks.map((task, t) => (
            <g key={task.y} className="scene-row" style={{ '--i': g * 3 + t + 1 } as CSSProperties}>
              <circle
                className={cn('scene-dot', task.dot)}
                cx={group.x + DOT_IN}
                cy={task.y}
                r={4}
              />
              <rect
                className="scene-bar"
                x={group.x + NAME_IN}
                y={task.y - 3}
                width={task.name}
                height={6}
                rx={3}
              />
            </g>
          ))}
        </g>
      ))}
      <g className="scene-chip">
        <rect
          className="scene-chip-fill"
          x={CHIP_X}
          y={firstTask.y - 7}
          width={38}
          height={14}
          rx={4}
        />
        <CircleDot
          className="scene-icon"
          x={CHIP_X + 4}
          y={firstTask.y - 4.5}
          size={9}
          strokeWidth={2}
        />
        <rect
          className="scene-bar"
          x={CHIP_X + 17}
          y={firstTask.y - 2}
          width={15}
          height={4}
          rx={2}
        />
      </g>
      <g className="scene-pr">
        <GitPullRequestArrow
          className="scene-icon"
          x={PR_X}
          y={firstTask.y - 5}
          size={10}
          strokeWidth={2}
        />
      </g>
      <g className="scene-row" style={{ '--i': 6 } as CSSProperties}>
        <circle className="scene-dot scene-orb" cx={ORCHESTRATOR.x + 4} cy={ORCHESTRATOR.y} r={4} />
        <rect
          className="scene-bar"
          x={ORCHESTRATOR.x + 16}
          y={ORCHESTRATOR.y - 3}
          width={ORCHESTRATOR.name}
          height={6}
          rx={3}
        />
      </g>
    </svg>
  );
}
