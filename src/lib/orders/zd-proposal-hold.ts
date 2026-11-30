/**
 * Mini-ZD: propozycja pusta albo jeden towar × 1 szt. bez pilnej linii nie powstaje. Nocny przebieg nie zapisuje
 * wiersza, więc termin cyklu się nie przesuwa — kolejnej nocy automat liczy jeszcze raz, a towar wchodzi do
 * następnej propozycji. Pilna linia (prośba albo koniec stanu przed kolejną dostawą — jak w minimum) idzie od razu.
 * Ta sama reguła w nocnym przebiegu (`zdProposalHoldReason`) i w backteście (`simulateZdBacktest`).
 * Liczy się to, co przyjedzie (sztuki po opakowaniach): 1 paczka po 10 szt. to nie mini-ZD.
 */
export function zdProposalIsMini(piecesPerLine: readonly number[]): boolean {
  const lines = piecesPerLine.filter((p) => p > 1e-9);
  return lines.length === 0 || (lines.length === 1 && lines[0]! <= 1 + 1e-9);
}

/** Powód wstrzymania do zapisu próby (panel dzienny: „dziś: …”); null = propozycja idzie dalej. */
export function zdProposalMiniHoldReason(piecesPerLine: readonly number[], urgent: boolean): string | null {
  if (urgent || !zdProposalIsMini(piecesPerLine)) return null;
  return piecesPerLine.some((p) => p > 1e-9)
    ? "za mało na ZD (1 towar × 1 szt.), dołączy do kolejnej propozycji"
    : "nic do zamówienia";
}
