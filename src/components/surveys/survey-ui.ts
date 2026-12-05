import { polishPlural, polishPluralWord } from "@/lib/email/polish-plural";
import { formatAutomatDay, warsawKeyFromIso } from "@/lib/orders/zd-automat-daily";
import { surveyDeadlineKeyFromClosesAt } from "@/lib/surveys/model";
import { todayDateKeyInWarsaw } from "@/lib/time/warsaw";

/** Ostatni dzień na odpowiedzi: „do jutra”, „do pt 12.12”; null = bez terminu. */
export function surveyDeadlineText(closesAt: string | null, now = new Date()): string | null {
  if (!closesAt) return null;
  const key = surveyDeadlineKeyFromClosesAt(closesAt);
  const day = formatAutomatDay(key, todayDateKeyInWarsaw(now));
  if (day === "dziś") return "do dziś";
  if (day === "jutro") return "do jutra";
  return `do ${day}`;
}

export function surveyDayText(iso: string | null, now = new Date()): string {
  if (!iso) return "";
  return formatAutomatDay(warsawKeyFromIso(iso), todayDateKeyInWarsaw(now));
}

export function surveyResponsesText(count: number): string {
  return polishPlural(count, "odpowiedź", "odpowiedzi", "odpowiedzi");
}

export function surveyQuestionsText(count: number): string {
  return polishPlural(count, "pytanie", "pytania", "pytań");
}

/** „7 z 18 handlowców” — liczebnik od całości. */
export function surveyParticipationText(answered: number, total: number): string {
  return `${answered} z ${total} ${polishPluralWord(total, "handlowca", "handlowców", "handlowców")}`;
}

export function surveyPercent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function surveyNumber(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
  return rounded.toLocaleString("pl-PL", { maximumFractionDigits: digits });
}

/** Listy ankiet: zakupy prowadzą je w swoim panelu, kierownik i handlowcy na Tablicy handlowca. */
export const SURVEYS_PROCUREMENT_PATH = "/zakupy/tablica/ankiety";
export const SURVEYS_SALES_PATH = "/tablica/ankiety";

/** „pyta dział zakupów” / „pyta Ewa N.” — kto pyta, w linii pod tytułem (imion nie odmieniamy). */
export function surveyFromText(authorName: string | null): string {
  return `pyta ${authorName ?? "dział zakupów"}`;
}

/**
 * Zdanie o tym, kto zobaczy odpowiedzi — przed wysłaniem i przy publikacji.
 * Nazwiska widzą prowadzący ankietę: dział zakupów i (w ankiecie kierownika) jej autor.
 */
export function surveyPrivacyText(
  anonymous: boolean,
  reader: "sales" | "owner" | "public" = "sales",
  authorName: string | null = null
): string {
  if (reader === "public") {
    if (anonymous) return "Ankieta anonimowa: nikt, także autor ankiety, nie zobaczy, kto co odpowiedział.";
    return authorName
      ? `${authorName} i dział zakupów zobaczą Twoje imię przy odpowiedziach.`
      : "Dział zakupów zobaczy Twoje imię przy odpowiedziach.";
  }
  if (reader === "owner") {
    if (authorName) {
      return anonymous
        ? "Nikt, także autor ankiety i dział zakupów, nie zobaczy, kto co odpowiedział."
        : "Autor ankiety i dział zakupów zobaczą, kto co odpowiedział. Handlowcy zobaczą tylko wyniki zbiorcze, bez nazwisk.";
    }
    return anonymous
      ? "Nikt, także dział zakupów, nie zobaczy, kto co odpowiedział."
      : "Dział zakupów zobaczy, kto co odpowiedział. Handlowcy zobaczą tylko wyniki zbiorcze, bez nazwisk.";
  }
  if (authorName) {
    return anonymous
      ? `Ankieta anonimowa: nikt, także ${authorName} i dział zakupów, nie zobaczy, kto co odpowiedział.`
      : `${authorName} i dział zakupów zobaczą Twoje imię przy odpowiedziach. Inni handlowcy zobaczą tylko wyniki zbiorcze, bez nazwisk.`;
  }
  return anonymous
    ? "Ankieta anonimowa: nikt, także dział zakupów, nie zobaczy, kto co odpowiedział."
    : "Dział zakupów zobaczy Twoje imię przy odpowiedziach. Inni handlowcy zobaczą tylko wyniki zbiorcze, bez nazwisk.";
}

/** Pole wyboru odpowiedzi — kafel, nie natywny input (DESIGN.md → „Jedno wybrane”: tło indigo-50, ring indigo-200). */
export const surveyChoiceTileClass =
  "flex min-h-12 w-full items-center gap-3 rounded-md border px-3.5 py-2.5 text-left text-[0.9375rem] leading-snug transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed";

export const surveyChoiceTileIdleClass = "border-slate-200 bg-card text-slate-800 hover:border-slate-300 hover:bg-slate-50";

export const surveyChoiceTileSelectedClass = "border-indigo-200 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-200";

/** „12 osób z linku” — liczebnik. */
export function surveyLinkPeopleText(count: number): string {
  return `${count} ${polishPluralWord(count, "osoba", "osoby", "osób")} z linku`;
}
