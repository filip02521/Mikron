/**
 * Punkt zamówienia propozycji automatu ZD. Towar wchodzi na propozycję, gdy jego pozycja (dostępne + otwarte ZD)
 * nie wystarczy do dostawy z następnej propozycji: dni pokrycia < cykl + czas dostawy + 25% czasu dostawy.
 * Wtedy zamawiany jest do celu (cel strategii). Towar z zapasem ponad ten punkt czeka — inaczej każdy cykl
 * dopisywał 1–2 sztuki „do celu” (dostawca C 14.12.2026: propozycja z samych drobnych braków).
 *
 * Zawsze wchodzą: prośba handlowca, brak stanu (pozycja ≤ 0), pozycja poniżej minimum stanów.
 * Jedna reguła dla nocnego przebiegu, „Przygotuj teraz”, przeliczenia i backtestu. Kreator (pełna lista) bez zmian.
 */

/** Bufor ponad cykl + czas dostawy — jak w celu strategii (`effectiveDniZapasu`). */
export const ZD_REORDER_LEAD_BUFFER_SHARE = 0.25;

export function zdReorderPointDays(cycleDays: number, leadDays: number): number {
  const cycle = Math.max(0, Number(cycleDays) || 0);
  const lead = Math.max(0, Number(leadDays) || 0);
  return cycle + lead + lead * ZD_REORDER_LEAD_BUFFER_SHARE;
}

export type ZdReorderLineFacts = {
  /** Dostępne + otwarte ZD, w sztukach. */
  positionPieces: number;
  /** Tempo po strategii (szt / dzień). */
  ratePerDay: number;
  /** Minimum stanów w sztukach (0 = brak). */
  minStockPieces: number;
  /** Sztuki pod prośby handlowców na tej linii. */
  prosbaPieces: number;
};

/** true = linia wchodzi na propozycję. */
export function zdLineAtReorderPoint(f: ZdReorderLineFacts, reorderDays: number): boolean {
  if (f.prosbaPieces > 0) return true;
  const position = Number(f.positionPieces) || 0;
  if (position <= 0) return true;
  if (f.minStockPieces > 0 && position < f.minStockPieces) return true;
  const rate = Number(f.ratePerDay) || 0;
  if (!(rate > 0)) return false;
  // Punkt w całych sztukach: popyt do kolejnej dostawy zaokrąglony w górę. Wolny towar (1 szt / 5 dni, próg ~5 dni)
  // zamawia się przy ostatniej sztuce, nie dopiero po jej sprzedaży — w backteście to była różnica 0% vs 9% dni braku.
  return position - 1e-9 <= Math.ceil(rate * reorderDays - 1e-9);
}

/**
 * Kreator: towar jest na liście, ale stan i otwarte ZD starczą do dostawy z kolejnego zamówienia — podpowiedź
 * „może poczekać” (ilości nie zmienia; Kreator liczy pełną listę „do celu”, automat ten towar by pominął).
 * Bez tempa sprzedaży, z prośbą, poniżej minimum albo bez danych o terminie — nigdy.
 */
export function zdLineCanWait(input: ZdReorderLineFacts & { orderPieces: number; reorderDays: number | null }): boolean {
  if (!(input.orderPieces > 0) || input.reorderDays == null || !(input.reorderDays > 0)) return false;
  if (!((Number(input.ratePerDay) || 0) > 0)) return false;
  return !zdLineAtReorderPoint(input, input.reorderDays);
}

/** Opis znacznika „może poczekać” (wiersz i karta Kreatora). */
export const ZD_CAN_WAIT_TITLE =
  "Stan i otwarte ZD starczą do dostawy z kolejnego zamówienia. Lista dobija go do celu zapasu albo do pełnej paczki — możesz go zdjąć i zamówić następnym razem. Ilość się nie zmienia sama.";
