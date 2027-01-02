/** Both quantities are pieces, regardless of the unit printed on the ZD. */
export function zdHistoryWarning(previous: number, current: number, date: string): string | null {
  if (!(previous > 0 && current > 0) || !Number.isFinite(previous) || !Number.isFinite(current)) return null;
  if (current < 3 * previous && 3 * current > previous) return null;
  return `ostatnio na ZD było ${previous} szt. (${date.slice(0, 10)}), teraz ${current} szt.`;
}
