import appIcon from '../../../../build/icon.svg';
import { useResource } from '@renderer/platform';
import { updateHeadline } from '@renderer/features/claudeUpdate';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { TextLink } from '@renderer/ui/primitives';
import { DetailItem, DetailList } from '@renderer/ui/blocks';
import { RELEASES_URL } from './releases';
import { dashVersion } from './resources';

export function AboutTab() {
  const appVersion = useResource(dashVersion, 'app').data ?? '';
  const updateStatus = useRuntime((s) => s.updateStatus);
  const showPage = useUi((s) => s.setSettingsPage);
  return (
    <>
      <div className="flex items-center gap-4">
        <img src={appIcon} alt="" className="size-14 rounded-xl" />
        <div className="grid gap-0.5">
          <h3 className="type-title">Dash</h3>
          <p className="type-caption">A desktop for running Claude Code across projects.</p>
        </div>
      </div>

      <DetailList>
        <DetailItem label="Version" copy={appVersion || undefined}>
          <span className="tabular-nums">{appVersion || '…'}</span>
        </DetailItem>
        <DetailItem label="Updates">
          <TextLink onClick={() => showPage('updates')}>{updateHeadline(updateStatus)}</TextLink>
        </DetailItem>
      </DetailList>

      <p className="type-caption flex flex-wrap gap-x-3 gap-y-1">
        <TextLink href="https://syv.ai">syv.ai</TextLink>
        <TextLink href="https://github.com/syv-ai/dash">Source on GitHub</TextLink>
        <TextLink href={RELEASES_URL}>Release notes</TextLink>
      </p>
    </>
  );
}
