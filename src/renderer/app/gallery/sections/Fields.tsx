import * as React from 'react';
import { Input, Select, Slider, Switch, Textarea } from '@renderer/ui/primitives';
import { SearchField, SwitchField } from '@renderer/ui/blocks';
import { Highlight, Segmented } from '@renderer/ui/components';
import { matchRanges } from '@renderer/lib';
import { noop, Section, Line } from '../GalleryParts';

export function Fields() {
  const [text, setText] = React.useState('feat/primitives');
  const [model, setModel] = React.useState<'opus' | 'sonnet' | 'haiku'>('opus');
  const [mode, setMode] = React.useState<'ask' | 'edits' | 'yolo'>('ask');
  const [on, setOn] = React.useState(true);
  const [level, setLevel] = React.useState(40);
  const [view, setView] = React.useState<'changed' | 'all' | 'staged'>('changed');
  const [query, setQuery] = React.useState('store');
  return (
    <Section title="Input · Textarea · Select · Switch · Slider · Segmented · SearchField">
      <Input value={text} onChange={(e) => setText(e.target.value)} aria-label="Branch" />
      <Line>
        <Input placeholder="Placeholder" className="w-40" aria-label="Placeholder" />
        <Input placeholder="Disabled" disabled className="w-40" aria-label="Disabled" />
      </Line>
      <Textarea placeholder="Describe the task…" rows={2} aria-label="Prompt" />
      <Select
        value={model}
        onValueChange={setModel}
        aria-label="Model"
        options={[
          { value: 'opus', label: 'Opus' },
          { value: 'sonnet', label: 'Sonnet' },
          { value: 'haiku', label: 'Haiku' },
        ]}
      />
      <Select
        value={mode}
        onValueChange={setMode}
        aria-label="Permission mode"
        options={[
          { value: 'ask', label: 'Ask' },
          { value: 'edits', label: 'Accept edits' },
          {
            value: 'yolo',
            label: 'Yolo',
            disabled: true,
            disabledReason: 'Claude Code turns it off in this folder.',
          },
        ]}
      />
      <Line>
        <Switch checked={on} onCheckedChange={setOn} aria-label="On" />
        <Switch checked={false} onCheckedChange={noop} aria-label="Off" />
        <Switch checked size="sm" onCheckedChange={noop} aria-label="Small" />
        <Switch checked disabled onCheckedChange={noop} aria-label="Disabled" />
        <div className="flex-1">
          <Slider value={level} onValueChange={setLevel} min={0} max={100} aria-label="Level" />
        </div>
      </Line>
      <SwitchField
        label="Let the agent reach Dash"
        hint="Exposes dashctl inside the task."
        checked={on}
        onCheckedChange={setOn}
      />
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: 'changed', label: 'Changed', count: 4 },
          { value: 'all', label: 'Files' },
          { value: 'staged', label: 'Staged', count: 0 },
        ]}
      />
      <Segmented
        value={view}
        onChange={setView}
        size="sm"
        fullWidth={false}
        options={[
          { value: 'changed', label: 'Changed' },
          { value: 'all', label: 'All' },
          { value: 'staged', label: 'Staged' },
        ]}
      />
      <SearchField
        open
        value={query}
        onChange={setQuery}
        placeholder="Search files"
        count="3 files"
      />
      <SearchField open value="" onChange={noop} placeholder="Search commits" busy />
      <p className="type-body">
        <Highlight
          text="src/state/uiStore.ts"
          ranges={matchRanges('src/state/uiStore.ts', query)}
        />
      </p>
    </Section>
  );
}
