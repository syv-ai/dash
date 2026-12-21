/** Narrows a PR listing to those from (`head`) or into (`base`) a branch, or
 *  reads the PRs `numbers` names instead, in any state. */
export interface PrListFilter {
  head?: string;
  base?: string;
  numbers?: readonly number[];
}
