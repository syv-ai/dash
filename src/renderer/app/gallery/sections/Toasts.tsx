import { GitMerge } from 'lucide-react';
import { Button } from '@renderer/ui/primitives';
import { errorText } from '@renderer/lib';
import { toast } from '@renderer/platform';
import { noop, Section } from '../GalleryParts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One button per toast variant, for review in both themes. */
export function Toasts() {
  const raise: Array<[string, () => void]> = [
    [
      'Info',
      () =>
        toast.info('No failed checks on PR #212', { description: 'They may have been re-run.' }),
    ],
    ['Success', () => toast.success('Review posted', { meta: 'sidebar-rail' })],
    [
      'Warning',
      () => toast.warning('Context at 80%', { description: 'sidebar-rail is near its limit.' }),
    ],
    [
      'Error',
      () =>
        toast.error('Setup failed for sidebar-rail', {
          description: 'pnpm install exited with code 1',
          action: { label: 'View output', onClick: noop },
        }),
    ],
    ['Copied', () => toast.copied('path', 'src/renderer/components/ui/Toaster.tsx')],
    [
      'Offer',
      () =>
        toast.offer('PR #212 merged', {
          meta: 'Archive sidebar-rail?',
          icon: GitMerge,
          action: { label: 'Archive', onClick: noop },
        }),
    ],
    [
      'Progress → success',
      () =>
        void toast.progress(sleep(1500), {
          loading: 'Fetching failed checks of PR #212…',
          success: () => ({
            kind: 'success',
            title: 'Fix CI prompt typed into sidebar-rail',
            description: 'Review it, then press Enter to send.',
          }),
          error: () => ({ kind: 'error', title: 'Unreachable' }),
        }),
    ],
    [
      'Progress → error',
      () =>
        void toast
          .progress(
            sleep(1500).then(() => Promise.reject(new Error('gh: not logged in'))),
            {
              loading: 'Fetching failed checks of PR #212…',
              success: () => null,
              error: (e) => ({
                kind: 'error',
                title: 'Couldn’t fetch checks',
                description: errorText(e),
              }),
            },
          )
          .catch(noop),
    ],
    [
      'Custom',
      () =>
        toast.custom('gallery-custom', (id) => (
          <div className="flex items-center gap-2 px-3 py-2.5">
            <span className="type-body flex-1">A persistent custom toast</span>
            <Button size="sm" variant="ghost" onClick={() => toast.dismiss(String(id))}>
              Close
            </Button>
          </div>
        )),
    ],
  ];
  return (
    <Section title="Toast">
      <div className="flex flex-wrap gap-2">
        {raise.map(([label, run]) => (
          <Button key={label} size="sm" variant="secondary" onClick={run}>
            {label}
          </Button>
        ))}
      </div>
    </Section>
  );
}
