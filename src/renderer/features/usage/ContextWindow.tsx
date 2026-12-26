import { Gauge } from 'lucide-react';
import type { ContextUsage } from '@shared/statusLine';
import { useRuntime } from '@renderer/state/runtime';
import { formatTokens } from '@renderer/lib';
import { EmptyState } from '@renderer/ui/primitives';
import { DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
import { contextShare } from './levels';

/** A task's context window: how full it is, in the words of the Session circle's tooltip, and the last request's tokens. */
export function ContextWindow({ taskId }: { taskId: string }) {
  const usage = useRuntime((s) => s.contextUsage[taskId]);
  if (!usage) {
    return (
      <EmptyState
        illustration={Gauge}
        title="No reading yet"
        description="How full the context window is shows here once Claude has replied."
      />
    );
  }
  return (
    <div className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto">
      <p className="type-body px-3 pt-4">{contextShare(usage)}</p>
      <LastRequest tokens={usage.lastRequest} />
    </div>
  );
}

function LastRequest({ tokens }: { tokens: ContextUsage['lastRequest'] }) {
  return (
    <DetailSection title="Last request">
      {tokens ? (
        <>
          <DetailList numeric>
            <Tokens label="Read from cache" count={tokens.cacheRead} />
            <Tokens label="Written to cache" count={tokens.cacheWrite} />
            <Tokens label="Uncached" count={tokens.input} />
            <Tokens label="Output" count={tokens.output} />
          </DetailList>
          <p className="type-caption">All but the output are in the window.</p>
        </>
      ) : (
        <p className="type-caption">Its tokens show here after the next reply.</p>
      )}
    </DetailSection>
  );
}

function Tokens({ label, count }: { label: string; count: number }) {
  return (
    <DetailItem label={label} title={`${count.toLocaleString()} tokens`}>
      {formatTokens(count)}
    </DetailItem>
  );
}
