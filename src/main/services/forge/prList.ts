/** Narrows a PR listing to those from (`head`) or into (`base`) a branch, or
 *  reads the PRs `numbers` names instead, in any state. */
export interface PrListFilter {
  head?: string;
  base?: string;
  numbers?: readonly number[];
  /** Fill each PR's `ci`, for a caller that shows it: ADO pays a read per PR
   *  for it; GitHub ignores this, its listing carrying `ci` anyway. */
  checks?: boolean;
}
