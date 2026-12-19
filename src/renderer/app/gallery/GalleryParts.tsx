import * as React from 'react';
import { Tabs } from '@renderer/ui/primitives';

export const noop = () => {};

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-well p-4">
      <h2 className="type-heading">{title}</h2>
      {children}
    </section>
  );
}

export function Line({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** A tab strip: positioned, so its sliding indicator places against it. */
export function Strip({
  label,
  value,
  onValueChange = noop,
  children,
}: {
  label: string;
  value: string;
  onValueChange?: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Tabs
      aria-label={label}
      value={value}
      onValueChange={onValueChange}
      className="relative flex items-center gap-2"
    >
      {children}
    </Tabs>
  );
}
