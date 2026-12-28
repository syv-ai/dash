import { useSettled } from '@renderer/platform';
import { ServedFrame } from './ServedFrame';

/** How long the text holds still before the page loads again: past a pause in typing. */
const PAGE_SETTLE_MS = 800;

/**
 * An HTML file's page with its scripts on (`ServedFrame`).
 *
 * `version` names the file version the page is of (`htmlScripts`). `html` is null while its images are read, or it would load twice.
 */
export function RunningFrame({ version, html }: { version: string; html: string | null }) {
  const settled = useSettled(html, PAGE_SETTLE_MS);
  return (
    <div className="h-full w-full bg-white">
      <ServedFrame
        page={settled === null ? null : { version, html: settled }}
        title="HTML preview"
        className="h-full w-full border-0"
      />
    </div>
  );
}
