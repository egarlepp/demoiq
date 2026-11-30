/**
 * Removes trailing "/" characters in one linear pass. Used instead of `.replace(/\/+$/, "")`, which backtracks
 * quadratically on long runs of slashes followed by another character (CodeQL js/polynomial-redos).
 */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return end === value.length ? value : value.slice(0, end);
}
