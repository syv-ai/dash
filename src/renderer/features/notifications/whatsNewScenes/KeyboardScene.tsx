import type { CSSProperties } from 'react';

const ROWS = [92, 128, 76, 110];

/** A list whose focus ring walks down two rows to ↓, then onto a row's button
 *  with tab (0.26.0, "Reach everything from the keyboard"). */
export function KeyboardScene() {
  return (
    <svg viewBox="0 0 640 156" aria-hidden="true" className="scene-walk block h-auto w-full">
      <rect
        className="scene-panel"
        pathLength={1}
        x={130}
        y={22}
        width={256}
        height={160}
        rx={12}
      />
      {ROWS.map((width, i) => (
        <g key={i} className="scene-row" style={{ '--i': i } as CSSProperties}>
          <rect className="scene-glyph" x={151} y={39 + i * 30} width={12} height={12} rx={3} />
          <rect className="scene-bar" x={173} y={42 + i * 30} width={width} height={6} rx={3} />
        </g>
      ))}
      <g className="scene-actions">
        <rect className="scene-glyph" x={328} y={97} width={16} height={16} rx={5} />
        <rect className="scene-glyph" x={352} y={97} width={16} height={16} rx={5} />
      </g>
      <rect className="scene-ring" x={139} y={31} width={238} height={28} rx={8} />
      <g className="scene-keys">
        <rect className="scene-key scene-key-arrow" x={430} y={60} width={36} height={36} rx={8} />
        <text className="scene-keytext" x={448} y={83}>
          ↓
        </text>
        <rect className="scene-key scene-key-tab" x={474} y={60} width={52} height={36} rx={8} />
        <text className="scene-keytext" x={500} y={83}>
          tab
        </text>
      </g>
    </svg>
  );
}
