import * as React from 'react';
import { FileText, Folder, Inbox } from 'lucide-react';
import { Button, EmptyState } from '@renderer/ui/primitives';
import { DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
import { ListRow, StatusDot, type AgentState } from '@renderer/ui/components';
import { Section } from '../GalleryParts';

export function Rows() {
  const [current, setCurrent] = React.useState('primitives');
  const tasks: Array<{ id: string; state: AgentState; time: string }> = [
    { id: 'needs-review', state: 'needs', time: '2m' },
    { id: 'flaky-test', state: 'fail', time: '9m' },
    { id: 'primitives', state: 'work', time: 'now' },
    { id: 'theme-tokens', state: 'done', time: '1h' },
    { id: 'old-spike', state: 'idle', time: '3d' },
  ];
  return (
    <Section title="ListRow · DetailList · EmptyState">
      <div className="flex flex-col">
        {tasks.map((t) => (
          <ListRow
            key={t.id}
            selected={t.id === current}
            onClick={() => setCurrent(t.id)}
            dimmed={t.state === 'idle'}
            leading={<StatusDot state={t.state} />}
            description={t.state === 'needs' ? 'Approve Bash: pnpm test' : undefined}
            trailing={t.time}
          >
            {t.id}
          </ListRow>
        ))}
        <ListRow size="sm" leading={<Folder size={14} strokeWidth={1.8} />} trailing="3">
          src/renderer
        </ListRow>
        <ListRow size="sm" leading={<FileText size={14} strokeWidth={1.8} />} trailing="M">
          Button.tsx
        </ListRow>
      </div>
      <div className="w-80">
        <DetailSection
          title="Task"
          action={
            <Button size="sm" variant="ghost">
              Edit
            </Button>
          }
        >
          <DetailList>
            <DetailItem label="Name">Fix the header</DetailItem>
            <DetailItem label="Branch" copy="fix/header">
              fix/header
            </DetailItem>
            <DetailItem label="Tokens" title="184,000 tokens">
              184k
            </DetailItem>
          </DetailList>
        </DetailSection>
      </div>
      <EmptyState
        icon={<Inbox size={14} strokeWidth={1.8} />}
        title="No archived tasks"
        description="Archived tasks show here"
        action={
          <Button size="sm" variant="secondary">
            Show all
          </Button>
        }
      />
    </Section>
  );
}
