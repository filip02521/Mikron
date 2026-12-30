/**
 * Horyzont zamówienia z czasem dostawy i harmonogramem — czysta logika.
 *
 * Opcja w Kreatorze ZD (domyślnie wyłączona): zamówienie ma wystarczyć
 * co najmniej do przyjazdu NASTĘPNEJ dostawy, nie tylko na „dni zapasu”.
 *
 *   L = czas dostawy (dni kalendarzowe) bez braków u dostawcy: w ilu dniach przychodzi z pierwszą dostawą 9 na 10
 *       pozycji ZD (≥50 pozycji w roku), inaczej p90 do pierwszej dostawy „Główne” (≥5 próbek), inaczej p50,
 *       bez próbek 7 dni,
 *   N = dni do kolejnego planowego zamówienia po dzisiejszym (harmonogram),
 *       dostawca „na żądanie” / bez harmonogramu → 0,
 *   H = max(Z, N + L), gdzie Z = dni zapasu z karty dostawcy (minimum).
 *
 * Te same L i N zasilają sygnały panelu („skończy się przed dostawą”) — te
 * nie zmieniają ilości, tylko ostrzegają.
 */

import { differenceInCalendarDays } from "date-fns";
import type { SupplierLocation } from "@/types/database";
import { zdReorderPointDays } from "@/lib/orders/zd-reorder-point";
import {
  calculateBusinessDate,
  calculateNextOrderDate,
  formatDateString,
  parseDateOnly,
  type OrderInterval,
} from "@/lib/orders/dates";
import {
  applyVacationLogic,
  filterApplicableVacationPeriods,
  isDateInVacationWindow,
  type VacationPeriod,
} from "@/lib/orders/vacations";

/** Bez próbek dostaw — ostrożne założenie (dni kalendarzowe). */
export const ZD_HORIZON_DEFAULT_LEAD_DAYS = 7;
/** p90 jest wiarygodne od tylu dostaw (jak w statystykach dostaw). */
export const ZD_HORIZON_MIN_SAMPLES_P90 = 5;
/** Od tylu pozycji ZD w ostatnim roku czas dostawy liczymy z pozycji, a nie z zamówień. */
export const ZD_HORIZON_MIN_LINES = 50;

export type ZdLeadTimeSource = "lines" | "p90" | "p50" | "default";
/** Czas od ZD do pierwszej dostawy, każda pozycja ZD liczona raz (dni kalendarzowe). */
export type ZdLineLead = { p50: number; p90: number; count: number };
export type ZdNextOrderSource = "schedule" | "interval" | "on_demand" | "none";

export type ZdOrderHorizon = {
  stockDays: number;
  /** null przy `leadSource` „lines” (tam liczą się od razu dni kalendarzowe) i „default”. */
  leadBusinessDays: number | null;
  /**
   * Czas dostawy bez braków: pozycja, której dostawca nie miał, zostaje w otwartym ZD i nie mówi, kiedy przyjedzie reszta.
   * Zamówienie na sam brakujący towar też liczyło się jak każde inne, dlatego najpierw pozycje, a nie zamówienia.
   */
  leadDays: number;
  /** p90 pełnej realizacji, razem z brakami. Tylko do pokazania. */
  fullLeadDays: number;
  /** Pomiar z pozycji ZD, także gdy jest ich za mało na `leadDays`. */
  lineLead: ZdLineLead | null;
  /**
   * Czas dostawy dla celu automatu ZD (max30_90) i pilności przy minimum: p90 do PIERWSZEJ dostawy.
   * Pełną realizację wydłużają pojedyncze pozycje z zaległości — one i tak wiszą
   * w otwartych ZD, więc liczenie ich w celu podbijało zapas wszystkich towarów dostawcy
   * (audyt 2026-10-23: Ivoclar 30 vs 17 dni rob.). Brak próbek pierwszej dostawy → `fullLeadDays`.
   * Nie bierze pomiaru z pozycji: dni celu i cykl automatu dobrał backtest przy tym liczeniu (`zdBacktestLeadDays`).
   */
  automatLeadDays: number;
  leadSource: ZdLeadTimeSource;
  leadSampleCount: number;
  nextOrderDate: string | null;
  nextOrderDays: number;
  nextOrderSource: ZdNextOrderSource;
  /**
   * Kolejne zamówienie z interwału wypadło w urlopie dostawcy i przesunęło się tak jak w harmonogramie
   * (Polska: po urlopie, zagranica: przed nim). null = bez przesunięcia.
   */
  nextOrderVacation: { note: "PRZESUNIETE_PO" | "PRZYSPIESZONE_PRZED"; vacationEnd: string } | null;
  /** H = max(Z, N + L). */
  horizonDays: number;
  /** O ile dni horyzont jest dłuższy niż zapas z karty (0 = bez zmiany ilości). */
  extendedByDays: number;
};

/**
 * To, co Kreator pokazuje o czasie dostawy i kolejnym zamówieniu niezależnie od opcji „Do kolejnej dostawy”:
 * skąd jest czas dostawy (opis „Dostawa trwa”) i czy kolejne zamówienie przesunął urlop (podpowiedź zapasu).
 */
export type ZdSupplierTiming = {
  leadSource: ZdLeadTimeSource;
  leadSampleCount: number;
  /** 0 przy „na żądanie” i bez planu — wtedy kolejnego zamówienia nie ma (patrz `nextOrderSource`). */
  nextOrderDays: number;
  nextOrderSource: ZdNextOrderSource;
  nextOrderVacation: ZdOrderHorizon["nextOrderVacation"];
};

export function zdSupplierTiming(h: ZdOrderHorizon | null): ZdSupplierTiming | null {
  if (!h) return null;
  return {
    leadSource: h.leadSource,
    leadSampleCount: h.leadSampleCount,
    nextOrderDays: h.nextOrderDays,
    nextOrderSource: h.nextOrderSource,
    nextOrderVacation: h.nextOrderVacation,
  };
}

/**
 * Dni punktu zamówienia dla podpowiedzi Kreatora „może poczekać” (jak w automacie: kolejne zamówienie + dostawa
 * + 25%). null, gdy kolejnego zamówienia nie ma (na żądanie, bez planu) — wtedy „poczekać do następnego razu” nie ma sensu.
 */
export function zdKreatorReorderDays(timing: ZdSupplierTiming | null | undefined, leadDays: number | null): number | null {
  if (!timing || leadDays == null) return null;
  if (timing.nextOrderSource !== "schedule" && timing.nextOrderSource !== "interval") return null;
  if (!(timing.nextOrderDays > 0)) return null;
  return zdReorderPointDays(timing.nextOrderDays, leadDays);
}

/** Dni robocze od dziś → dni kalendarzowe (weekendy i polskie święta). */
export function businessToCalendarDays(todayKey: string, businessDays: number): number {
  const today = parseDateOnly(todayKey);
  if (!today || !(businessDays > 0)) return 0;
  return Math.max(0, differenceInCalendarDays(calculateBusinessDate(today, businessDays), today));
}

export function resolveZdOrderHorizon(input: {
  todayKey: string;
  stockDays: number;
  onDemand: boolean;
  /** schedule.computed_next_date — najbliższe planowe zamówienie. */
  nextOrderDate: string | null;
  interval: OrderInterval | null;
  /** Kwantyle czasu dostawy (dni robocze) dla zamówień „Główne”. */
  lead: { p50: number | null; p90: number | null; nOrders: number; p50FirstReceipt?: number | null; p90FirstReceipt?: number | null } | null;
  lineLead?: ZdLineLead | null;
  /**
   * Kwantyle tylko dla automatu: wszystkie ZD → FZ z Subiekta. Dla dostawców „OSOBNO” statystyki główne/uzupełniające
   * pochodzą z przyjęć w aplikacji (Subiekt ich nie rozróżnia), a automat zamawia jak każde ZD — mierzy ZD → faktura.
   */
  automatLead?: { p50: number | null; p90: number | null; nOrders: number; p90FirstReceipt?: number | null } | null;
  /** Urlopy dostawcy — kolejne zamówienie liczone z interwału omija je jak harmonogram (`applyVacationLogic`). */
  vacations?: readonly VacationPeriod[];
  location?: SupplierLocation;
}): ZdOrderHorizon {
  const stockDays = Math.max(1, Math.round(input.stockDays));

  let leadBusinessDays: number | null = null;
  let leadSource: ZdLeadTimeSource = "default";
  if (input.lead?.p90 != null && input.lead.nOrders >= ZD_HORIZON_MIN_SAMPLES_P90) {
    leadBusinessDays = input.lead.p90;
    leadSource = "p90";
  } else if (input.lead?.p50 != null && input.lead.nOrders > 0) {
    leadBusinessDays = input.lead.p50;
    leadSource = "p50";
  }
  const fullLeadDays =
    leadBusinessDays != null
      ? businessToCalendarDays(input.todayKey, leadBusinessDays)
      : ZD_HORIZON_DEFAULT_LEAD_DAYS;
  const automatLeadDays = (() => {
    const al = input.automatLead;
    if (al && al.p90 != null && al.nOrders >= ZD_HORIZON_MIN_SAMPLES_P90) {
      const full = businessToCalendarDays(input.todayKey, al.p90);
      return al.p90FirstReceipt != null ? Math.min(full, businessToCalendarDays(input.todayKey, al.p90FirstReceipt)) : full;
    }
    const firstP90 = input.lead?.p90FirstReceipt;
    return firstP90 != null && (input.lead?.nOrders ?? 0) >= ZD_HORIZON_MIN_SAMPLES_P90
      ? Math.min(fullLeadDays, businessToCalendarDays(input.todayKey, firstP90))
      : fullLeadDays;
  })();
  const lineLead = input.lineLead ?? null;
  let leadDays = fullLeadDays;
  let leadSampleCount = input.lead?.nOrders ?? 0;
  const first = leadSource === "p90" ? input.lead?.p90FirstReceipt : leadSource === "p50" ? input.lead?.p50FirstReceipt : null;
  if (lineLead && lineLead.count >= ZD_HORIZON_MIN_LINES) {
    leadDays = lineLead.p90;
    leadBusinessDays = null;
    leadSource = "lines";
    leadSampleCount = lineLead.count;
  } else if (first != null && leadBusinessDays != null && first < leadBusinessDays) {
    leadDays = businessToCalendarDays(input.todayKey, first);
    leadBusinessDays = first;
  }

  // Kolejne zamówienie PO dzisiejszym: gdy plan wypada dziś / jest zaległy,
  // to właśnie składamy to zamówienie — następne liczymy z interwału.
  const today = parseDateOnly(input.todayKey)!;
  let nextOrderDate: string | null = null;
  let nextOrderSource: ZdNextOrderSource = "none";
  let nextOrderVacation: ZdOrderHorizon["nextOrderVacation"] = null;
  if (input.onDemand) {
    nextOrderSource = "on_demand";
  } else {
    // Planowa data z harmonogramu ma już urlopy w sobie (`computed_next_date`).
    const planned = parseDateOnly(input.nextOrderDate);
    if (planned && differenceInCalendarDays(planned, today) > 0) {
      nextOrderDate = formatDateString(planned);
      nextOrderSource = "schedule";
    } else if (input.interval) {
      let next = calculateNextOrderDate(today, input.interval);
      // Dziś składamy zamówienie planowe — kolejne z interwału omija urlop dostawcy tak jak harmonogram
      // (dostawca „co 2 tyg.” z urlopem świątecznym na 4 tygodnie: kolejne zamówienie wypadało w urlopie,
      // a zapas liczony do niego nie starczał do dostawy po urlopie).
      const vacations = filterApplicableVacationPeriods([...(input.vacations ?? [])], today);
      const vac = next ? vacations.find((v) => isDateInVacationWindow(next!, v)) : undefined;
      if (vac) {
        const shifted = applyVacationLogic({
          orderDate: today,
          shiftDate: null,
          interval: input.interval,
          location: input.location ?? "POLSKA",
          vacations,
        });
        const note = shifted.vacationNote;
        if (shifted.nextDate && (note === "PRZESUNIETE_PO" || note === "PRZYSPIESZONE_PRZED")) {
          next = shifted.nextDate;
          nextOrderVacation = { note, vacationEnd: formatDateString(vac.end) };
        }
      }
      if (next) {
        nextOrderDate = formatDateString(next);
        nextOrderSource = "interval";
      }
    }
  }
  const nextOrderDays = nextOrderDate
    ? Math.max(0, differenceInCalendarDays(parseDateOnly(nextOrderDate)!, today))
    : 0;

  const horizonDays = Math.max(stockDays, nextOrderDays + leadDays);
  return {
    stockDays,
    leadBusinessDays,
    leadDays,
    fullLeadDays,
    lineLead,
    automatLeadDays,
    leadSource,
    leadSampleCount,
    nextOrderDate,
    nextOrderDays,
    nextOrderSource,
    nextOrderVacation,
    horizonDays,
    extendedByDays: horizonDays - stockDays,
  };
}

export type ZdDeliveryRisk = "before_delivery" | "before_next_delivery";

/**
 * Sygnał z dni zapasu: towar skończy się, zanim przyjedzie zamówienie złożone
 * dziś (before_delivery) albo przed dostawą z kolejnego planowego zamówienia.
 * Uwzględnia towar już w drodze (otwarte ZD) — liczymy na stanie + w drodze.
 */
export function zdDeliveryRisk(input: {
  daysOfCoverWithIncoming: number | null;
  horizon: Pick<ZdOrderHorizon, "leadDays" | "nextOrderDays">;
}): ZdDeliveryRisk | null {
  const cover = input.daysOfCoverWithIncoming;
  if (cover == null) return null;
  if (cover < input.horizon.leadDays) return "before_delivery";
  if (cover < input.horizon.nextOrderDays + input.horizon.leadDays) return "before_next_delivery";
  return null;
}

function plDate(key: string): string {
  const [y, m, d] = key.split("-");
  return y && m && d ? `${d}.${m}` : key;
}

/**
 * Opis horyzontu po polsku — Kreator (komunikat) i panel Braki.
 * `stockRaised`: dni w polu wpisane ponad kartę — wtedy to nie „zapas z karty”.
 */
export function formatZdHorizonBreakdown(h: ZdOrderHorizon, opts?: { stockRaised?: boolean }): string {
  const lead =
    h.leadSource === "default"
      ? `dostawa ~${h.leadDays} d (brak historii dostaw - założenie)`
      : h.leadSource === "lines"
        ? `dostawa ~${h.leadDays} d (9 na 10 pozycji z ${h.leadSampleCount}, bez braków u dostawcy)`
        : `dostawa ~${h.leadDays} d (${h.leadSource === "p90" ? "9 na 10 dostaw" : "mediana"} z ${h.leadSampleCount} dostaw, ${h.leadBusinessDays} dni rob.)`;
  const next =
    h.nextOrderSource === "on_demand"
      ? "dostawca na żądanie - bez kolejnego zamówienia"
      : h.nextOrderDate
        ? `kolejne zamówienie ${plDate(h.nextOrderDate)} (za ${h.nextOrderDays} d)`
        : "brak terminu kolejnego zamówienia";
  const result =
    h.extendedByDays > 0
      ? `Cel liczony na ${h.horizonDays} dni (${h.nextOrderDays} + ${h.leadDays}) zamiast ${h.stockDays} - zamówienie wystarczy do kolejnej dostawy.`
      : `${opts?.stockRaised ? "Wpisany zapas" : "Zapas z karty"} (${h.stockDays} d) pokrywa czas do kolejnej dostawy - ilości bez zmian.`;
  return `${next}; ${lead}. ${result}`;
}
