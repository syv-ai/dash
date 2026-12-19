import * as React from 'react';
import { ProgressRing } from '@renderer/ui/components';
import { usageColor } from '@renderer/features/usage';
import { Section } from '../GalleryParts';

export function Rings() {
  return (
    <Section title="ProgressRing · usageColor">
      <div className="grid grid-cols-5 justify-items-center gap-2">
        {[10, 45, 70, 95].map((v) => (
          <ProgressRing
            key={v}
            value={v}
            size={44}
            stroke={4}
            color={usageColor(v)}
            aria-label={`Usage ${v}%`}
          >
            <span className="text-sm font-semibold tabular-nums">{v}%</span>
          </ProgressRing>
        ))}
        <ProgressRing value={null} size={44} stroke={4} aria-label="No reading">
          <span className="text-sm font-semibold text-ink-3">—</span>
        </ProgressRing>
      </div>
      {/* The colour ramp: ink below 65 %, amber at 65 %, red at 100 %. */}
      <div className="flex h-3 overflow-hidden rounded-full">
        {Array.from({ length: 51 }, (_, i) => (
          <div
            key={i}
            className="flex-1 bg-(--swatch)"
            style={{ '--swatch': usageColor(i * 2) } as React.CSSProperties}
          />
        ))}
      </div>
      <div className="grid grid-cols-5 justify-items-center gap-2">
        {[0, 40, 65, 82, 100].map((v) => (
          <ProgressRing
            key={v}
            value={v}
            size={32}
            stroke={3}
            color={usageColor(v)}
            aria-label={`Usage ${v}%`}
          >
            <span className="text-xs font-semibold tabular-nums">{v}</span>
          </ProgressRing>
        ))}
      </div>
    </Section>
  );
}
