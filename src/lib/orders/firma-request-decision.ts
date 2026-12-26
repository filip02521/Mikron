/**
 * Prośba handlowca: zamówić teraz, poczekać do głównego zamówienia, nie zamawiać czy wyjaśnić.
 * Program liczy fakty i podpowiedź, decyzję podejmuje pracownik firmy AI, a ZD zatwierdza właściciel.
 * Czysta funkcja; dane zbiera `services/firma-requests.ts`.
 */

export type RequestDecision = "zamów teraz" | "czekaj" | "nie zamawiaj" | "wyjaśnij";

/** Planowe zamówienie w tylu dniach roboczych jest „blisko”: prośba może na nie poczekać. */
export const REQUEST_WAIT_MAX_BUSINESS_DAYS = 3;

export type RequestDecisionFacts = {
  /** Sztuki, których handlowiec nadal potrzebuje (po częściowym wycofaniu); null = nie da się odczytać. */
  pieces: number | null;
  /** Czego brakuje w prośbie, np. „ilość”. */
  gaps: readonly string[];
  flag: "pilne" | "do wyjaśnienia" | "czeka na klienta" | "wstrzymane" | "do sprawdzenia" | null;
  /** Handlowiec zgłosił, że towaru nie ma na stanie. */
  stockOut: boolean;
  /** Ta sama osoba, klient, towar i ilość w starszej otwartej prośbie. */
  duplicateOf: string | null;
  /** Wolne sztuki dla tej prośby po obsłużeniu starszych; null = towar bez danych. */
  freeStock: number | null;
  freeIncoming: number | null;
  /** Na ile dni starczy zapasu razem z towarem w drodze; null = bez sprzedaży albo bez danych. */
  coverDays: number | null;
  leadDays: number;
  today: string;
  /** Następne zamówienie główne; null = dostawca tylko na zgłoszenie albo bez planu. */
  nextOrderDate: string | null;
  businessDaysToNextOrder: number | null;
  /** Dostawca ma dziś urlop, do tego dnia włącznie. */
  vacationUntil: string | null;
};

export type RequestDecisionResult = {
  wynik: RequestDecision;
  powod: string;
  /** Do kiedy czekamy; null, gdy datę ustala człowiek. */
  do: string | null;
  /** Główne przesuwa harmonogram dostawcy, uzupełniające go zostawia. */
  zamowienie: "główne" | "uzupełniające" | null;
};

export function decideRequest(f: RequestDecisionFacts): RequestDecisionResult {
  const due = f.nextOrderDate != null && f.nextOrderDate <= f.today;
  const now = (powod: string): RequestDecisionResult => ({ wynik: "zamów teraz", powod, do: null, zamowienie: due ? "główne" : "uzupełniające" });
  const wait = (powod: string, until: string | null): RequestDecisionResult => ({ wynik: "czekaj", powod, do: until, zamowienie: null });
  const other = (wynik: "nie zamawiaj" | "wyjaśnij", powod: string): RequestDecisionResult => ({ wynik, powod, do: null, zamowienie: null });

  if (f.pieces === 0) return other("nie zamawiaj", "handlowiec wycofał całą ilość");
  if (f.flag === "wstrzymane" || f.flag === "czeka na klienta") return wait(`flaga zakupów: ${f.flag}`, null);
  if (f.gaps.length) return other("wyjaśnij", `brakuje: ${f.gaps.join(", ")}`);
  if (f.flag === "do wyjaśnienia" || f.flag === "do sprawdzenia") return other("wyjaśnij", `flaga zakupów: ${f.flag}`);
  if (f.duplicateOf) return other("nie zamawiaj", `powtórzenie starszej prośby ${f.duplicateOf}`);
  // Zgłoszony brak na stanie: stan z analizy jest nieaktualny, więc go nie używamy.
  if (f.pieces != null && !f.stockOut) {
    if (f.freeStock != null && f.freeStock >= f.pieces) return other("nie zamawiaj", `${f.pieces} szt. jest wolne w magazynie`);
    if ((f.freeStock ?? 0) + (f.freeIncoming ?? 0) >= f.pieces) return other("nie zamawiaj", `${f.pieces} szt. jest wolne w magazynie i w drodze`);
  }
  if (f.vacationUntil) return wait(`urlop dostawcy do ${f.vacationUntil}${f.flag === "pilne" || f.stockOut ? "; pilne, więc sprawdź innego dostawcę" : ""}`, f.vacationUntil);
  if (f.flag === "pilne") return now("flaga zakupów: pilne");
  if (f.stockOut) return now("handlowiec zgłosił brak na stanie");
  if (due) return now("dziś jest termin głównego zamówienia albo już minął");
  if (f.coverDays != null && f.coverDays < f.leadDays) return now(`zapasu starczy na ${Math.floor(f.coverDays)} dni, a dostawa trwa ok. ${f.leadDays} dni`);
  if (f.nextOrderDate == null || f.businessDaysToNextOrder == null) return now("dostawca bez planowego terminu, nie ma na co czekać");
  if (f.businessDaysToNextOrder <= REQUEST_WAIT_MAX_BUSINESS_DAYS) return wait("główne zamówienie jest blisko", f.nextOrderDate);
  return now(`do głównego zamówienia zostało ${f.businessDaysToNextOrder} dni roboczych`);
}
