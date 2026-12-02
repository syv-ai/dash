/** Narrows a PR listing to those from (`head`) or into (`base`) a branch. */
export interface PrListFilter {
  head?: string;
  base?: string;
}
