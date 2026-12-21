import type { CiState } from '@shared/pr';
import { Tooltip } from '@renderer/ui/primitives';
import { CheckStateIcon } from './CheckStateIcon';
import { checkLook } from './prStatus';
import { ciLabel } from './labels';

/** A PR's checks rolled up into one solid icon (`checkLook`): a tick when all
 *  pass (or skip), a cross when any fails, an amber pulse while any runs, a
 *  neutral question when some couldn't be read and none of those says more
 *  (Overview's folded Checks band, Finish review's Checks row). */
export function ChecksRollupIcon({ ci }: { ci: CiState }) {
  const { icon } = checkLook(ci);
  const label = ciLabel(ci);
  return (
    <Tooltip
      content={{
        icon,
        title: 'Checks',
        body: label.charAt(0).toUpperCase() + label.slice(1),
      }}
    >
      <span className="flex">
        <CheckStateIcon state={ci} label={label} />
      </span>
    </Tooltip>
  );
}
