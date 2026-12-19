import * as React from 'react';
import { PillTab, PillTabIndicator } from '@renderer/ui/blocks';
import { Section, Strip } from '../GalleryParts';

export function PillTabs() {
  const [tabs, setTabs] = React.useState(['App.tsx', 'index.css', 'README.md']);
  const [active, setActive] = React.useState('App.tsx');
  return (
    <Section title="PillTab">
      <Strip label="Open files" value={active} onValueChange={setActive}>
        <PillTabIndicator active={active} />
        {tabs.map((t) => (
          <PillTab
            key={t}
            value={t}
            onClose={() => setTabs((all) => all.filter((x) => x !== t))}
            closeLabel={`Close ${t}`}
            indicator={
              <span className={`size-1.5 rounded-full ${t === 'index.css' ? 'bg-ink-2' : ''}`} />
            }
          >
            {t}
          </PillTab>
        ))}
      </Strip>
      <Strip label="Services" value="dev">
        <PillTabIndicator active="dev" tone="service" />
        <PillTab tone="service" value="dev">
          dev
        </PillTab>
        <PillTab tone="service" value="api">
          api
        </PillTab>
      </Strip>
    </Section>
  );
}
