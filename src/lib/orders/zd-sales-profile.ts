/**
 * Profil sprzedaży 12 × 30 dni — czysta logika (bez I/O).
 *
 * Bazowy cel z Subiekta = sprzedaż w oknie ÷ dni okna × dni zapasu, więc każda
 * sprzedaż w oknie trafia w cel. Profil pozwala odróżnić:
 *   - spike  — bieżące okno ≥ 3× typowego miesiąca i wyraźnie ponad każdy wcześniejszy
 *              (jednorazowa duża sprzedaż),
 *   - lumpy  — jak spike, ale tak duże miesiące już były (sprzedaż falami — nie ruszamy),
 *   - rare   — sprzedaż w ≤ 3 z 12 okien (kupowany pod zamówienie?),
 *   - new    — sprzedaż dopiero w ostatnich 3 oknach (nowość — nie ruszamy),
 *   - rising — poprzednie okno też wysokie (wzrost — nie ruszamy),
 *   - steady — reszta.
 *
 * Wygładzenie (opcja w Kreatorze, domyślnie wyłączona) tylko OBNIŻA sprzedaż
 * w oknie: spike → typowy miesiąc (max z mediany i p75), rare → średnia z 12 okien.
 * Sprzedaż pod zrealizowane prośby odejmujemy przed klasyfikacją — prośba jest
 * zamawiana osobno, więc nie powinna drugi raz budować zapasu.
 */

import { polishPluralWord } from "@/lib/email/polish-plural";
import { sales90FromProfile, ZD_DEMAND_CAP_WINDOWS, ZD_DEMAND_FLOOR_WINDOWS } from "@/lib/orders/zd-demand-policy";

export const ZD_SALES_PROFILE = {
  windows: 12,
  windowDays: 30,
  /** Bieżące okno (w przeliczeniu na 30 dni) ≥ tyle × typowy miesiąc → skok. */
  spikeRatio: 3,
  /** Skok tylko od tylu sztuk w bieżącym oknie (na 30 dni). */
  spikeMinPieces: 5,
  /** Wcześniejsze okno ≥ tyle × bieżące → duże miesiące się powtarzają (falami), nie jednorazowy skok. */
  spikeRepeatShare: 0.67,
  /** Okno przed bieżącym ≥ tyle × typowy → wzrost, nie skok. */
  risingRatio: 1.5,
  /** Sprzedaż w najwyżej tylu oknach z 12 → rzadki. */
  rareMaxActiveWindows: 3,
  /** Pierwsza sprzedaż w ostatnich tylu oknach → nowość. */
  newWithinWindows: 3,
} as const;

export type ZdSalesProfileKind = "steady" | "rare" | "spike" | "lumpy" | "new" | "rising" | "none";

/** Dołączane do wiersza API i dalej do wiersza Kreatora (przeżywa przeliczenia w przeglądarce). */
export type ZdSalesProfileLineMeta = {
  kind: ZdSalesProfileKind;
  /** Okna 30-dniowe, od najstarszego (sztuki karty). */
  windows: number[];
  activeWindows: number;
  /** Mediana okien sprzed bieżącego okna Kreatora. */
  typicalMonthly: number;
  /** Bieżące okno Kreatora w przeliczeniu na 30 dni (po odjęciu próśb). */
  currentMonthly: number;
  /** Sprzedaż w oknie z Subiekta, przed wygładzeniem. */
  rawSprzedazOkres: number;
  /** Sztuki z zrealizowanych próśb w oknie (odjęte, gdy wygładzenie włączone). */
  prosbaPieces: number;
  /** Opcja wygładzenia była włączona przy tym Policz (profil zastępuje stary „skok”). */
  smoothing: boolean;
  /** Wygładzenie faktycznie zmieniło sprzedaż w oknie. */
  applied: boolean;
  /** Sprzedaż w oknie po wygładzeniu ÷ przed (1 = bez zmian). */
  factor: number;
};

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1));
  return s[idx]!;
}

export function classifyZdSalesProfile(input: {
  windows: readonly number[];
  /** Sprzedaż w oknie Kreatora (po odjęciu próśb, jeśli dotyczy). */
  currentSales: number;
  currentDays: number;
}): {
  kind: ZdSalesProfileKind;
  activeWindows: number;
  typicalMonthly: number;
  robustMonthly: number;
  meanMonthly: number;
  currentMonthly: number;
} {
  const p = ZD_SALES_PROFILE;
  const w = input.windows.map((x) => Math.max(0, Number(x) || 0));
  const days = Math.max(1, input.currentDays);
  const currentMonthly = (Math.max(0, input.currentSales) / days) * p.windowDays;
  // Okna nakładające się na bieżące okno Kreatora nie są „historią”.
  const overlap = Math.min(w.length - 1, Math.max(1, Math.ceil(days / p.windowDays)));
  const prev = w.slice(0, w.length - overlap);
  // Typowy miesiąc liczony od pierwszej sprzedaży: zera sprzed wprowadzenia towaru to nie „słaby miesiąc”.
  const firstPrev = prev.findIndex((x) => x > 0);
  const life = firstPrev < 0 ? prev : prev.slice(firstPrev);
  const typicalMonthly = median(life);
  const robustMonthly = Math.max(typicalMonthly, percentile(life, 0.75));
  // Średnia od pierwszej sprzedaży: miesiące sprzed wprowadzenia towaru nie zaniżają tempa
  // (nowość z jedną sprzedażą w bieżącym oknie dostawała 1/12).
  const firstAny = w.findIndex((x) => x > 0);
  const sinceFirst = firstAny < 0 ? w : w.slice(firstAny);
  const meanMonthly = sinceFirst.length ? sinceFirst.reduce((a, b) => a + b, 0) / sinceFirst.length : 0;
  const activeWindows = w.filter((x) => x > 0).length;
  const base = { activeWindows, typicalMonthly, robustMonthly, meanMonthly, currentMonthly };

  if (activeWindows === 0 && currentMonthly <= 0) return { kind: "none", ...base };
  // Nowość = sprzedaż powtarza się w ostatnich oknach. Jedna sprzedaż po roku ciszy
  // to raczej zakup pod klienta (rzadki), nie nowy towar.
  const firstActive = w.findIndex((x) => x > 0);
  if (firstActive >= w.length - p.newWithinWindows && activeWindows >= 2) {
    return { kind: "new", ...base };
  }
  if (activeWindows <= p.rareMaxActiveWindows) return { kind: "rare", ...base };

  const floor = Math.max(1, typicalMonthly);
  const before = prev[prev.length - 1] ?? 0;
  if (currentMonthly >= p.spikeMinPieces && currentMonthly >= p.spikeRatio * floor) {
    if (before >= p.risingRatio * floor) return { kind: "rising", ...base };
    const peak = Math.max(0, ...prev);
    return { kind: peak >= p.spikeRepeatShare * currentMonthly ? "lumpy" : "spike", ...base };
  }
  return { kind: "steady", ...base };
}

/**
 * Sprzedaż w oknie po wygładzeniu (sztuki karty). Nigdy nie podnosi.
 * `smoothing=false` → tylko klasyfikacja (znaczniki), sprzedaż bez zmian.
 */
export function resolveZdSalesProfile(input: {
  windows: readonly number[];
  sprzedazOkres: number;
  dniOkresu: number;
  prosbaPieces: number;
  smoothing: boolean;
  /** Odejmij prośby także bez wygładzenia (strategia z podłogą 90 d). */
  subtractProsba?: boolean;
  /** Co wygładzać; domyślnie skok i rzadka sprzedaż. Strategia max30_90 — tylko skok. */
  smoothKinds?: readonly ZdSalesProfileKind[];
}): ZdSalesProfileLineMeta {
  const raw = Math.max(0, input.sprzedazOkres);
  const prosba = Math.min(raw, Math.max(0, input.prosbaPieces));
  const afterProsba = input.smoothing || input.subtractProsba ? raw - prosba : raw;
  const c = classifyZdSalesProfile({
    windows: input.windows,
    currentSales: afterProsba,
    currentDays: input.dniOkresu,
  });
  let smoothed = afterProsba;
  if (input.smoothing && c.currentMonthly > 0 && (input.smoothKinds ?? ["spike", "rare"]).includes(c.kind)) {
    const target =
      c.kind === "spike" ? c.robustMonthly : c.kind === "rare" ? c.meanMonthly : c.currentMonthly;
    smoothed = afterProsba * Math.min(1, target / c.currentMonthly);
  }
  const factor = raw > 0 ? smoothed / raw : 1;
  return {
    kind: c.kind,
    windows: input.windows.map((x) => Math.max(0, Number(x) || 0)),
    activeWindows: c.activeWindows,
    typicalMonthly: c.typicalMonthly,
    currentMonthly: c.currentMonthly,
    rawSprzedazOkres: raw,
    prosbaPieces: prosba,
    smoothing: input.smoothing,
    applied: factor < 1 - 1e-9,
    factor,
  };
}

/**
 * Wiersz API po wygładzeniu: sprzedaż, tempo i cel skalowane tym samym czynnikiem.
 * celZapasu z API = (sprzedaż / dniOkresu) × dniZapasu + zapasMin → skalujemy część
 * zależną od sprzedaży; doZamowienia przeliczamy wzorem API.
 */
export function applyZdSalesProfileToLine<
  T extends {
    sprzedazOkres?: number | null;
    sprzedazDziennie?: number | null;
    wzNiepowiazaneOkres?: number | null;
    celZapasu?: number | null;
    doZamowienia?: number | null;
    dostepne?: number | null;
    otwarteZd?: number | null;
    otwarteZkBezRez?: number | null;
  },
>(line: T, meta: ZdSalesProfileLineMeta, zapasMin: number): T & { salesProfile: ZdSalesProfileLineMeta } {
  if (!meta.applied) return { ...line, salesProfile: meta };
  const f = meta.factor;
  const sprzedaz = Math.max(0, Number(line.sprzedazOkres) || 0) * f;
  const celRaw = Math.max(0, Number(line.celZapasu) || 0);
  const min = Math.max(0, zapasMin);
  const cel = Math.max(0, celRaw - min) * f + Math.min(min, celRaw);
  const doZamowienia = Math.max(
    0,
    cel +
      Math.max(0, Number(line.otwarteZkBezRez) || 0) -
      (Number(line.dostepne) || 0) -
      Math.max(0, Number(line.otwarteZd) || 0)
  );
  return {
    ...line,
    sprzedazOkres: sprzedaz,
    sprzedazDziennie: Math.max(0, Number(line.sprzedazDziennie) || 0) * f,
    wzNiepowiazaneOkres: Math.min(Math.max(0, Number(line.wzNiepowiazaneOkres) || 0), sprzedaz),
    celZapasu: cel,
    doZamowienia,
    salesProfile: meta,
  };
}

/**
 * Okna profilu z jednorazowymi skokami ściętymi do typowego miesiąca (od `from`). Skok jak w `classifyZdSalesProfile`:
 * ≥ 3× typowego miesiąca historii przed oknem, takich miesięcy jeszcze nie było, a sąsiednie okna nie są wysokie
 * (to wzrost, nie jednorazowa sprzedaż). Rzadka sprzedaż i nowość — bez zmian.
 */
export function capZdSalesProfileSpikes(windows: readonly number[], from = windows.length - ZD_DEMAND_FLOOR_WINDOWS): number[] {
  const p = ZD_SALES_PROFILE;
  const w = windows.map((x) => Math.max(0, Number(x) || 0));
  const firstActive = w.findIndex((x) => x > 0);
  const activeWindows = w.filter((x) => x > 0).length;
  if (firstActive < 0 || activeWindows <= p.rareMaxActiveWindows || firstActive >= w.length - p.newWithinWindows) return w;
  const out = w.slice();
  for (let k = Math.max(1, from); k < w.length; k += 1) {
    const prev = w.slice(0, k);
    const first = prev.findIndex((x) => x > 0);
    if (first < 0) continue;
    const life = prev.slice(first);
    const typical = median(life);
    const floor = Math.max(1, typical);
    const x = w[k]!;
    if (x < p.spikeMinPieces || x < p.spikeRatio * floor) continue;
    if (w[k - 1]! >= p.risingRatio * floor || (w[k + 1] ?? 0) >= p.risingRatio * floor) continue;
    if (Math.max(...life) >= p.spikeRepeatShare * x) continue;
    out[k] = Math.max(typical, percentile(life, 0.75));
  }
  return out;
}

/**
 * Podłoga 90 d strategii: sprzedaż z trzech ostatnich okien profilu po odjęciu próśb (per okno), z jednorazowym
 * skokiem liczonym jak typowy miesiąc. Bez tego skok podnosi tempo przez trzy miesiące, a cel strategii (cykl +
 * dostawa + bufor) zamawia go prawie w całości.
 */
export function sales90CappedFromProfile(
  windows: readonly number[] | null | undefined,
  prosbaByWindow?: readonly number[]
): number | null {
  if (!windows || windows.length < ZD_DEMAND_FLOOR_WINDOWS) return null;
  const off = windows.length - ZD_DEMAND_FLOOR_WINDOWS;
  const net = windows.map((x, i) =>
    Math.max(0, (Number(x) || 0) - (i >= off ? Math.max(0, prosbaByWindow?.[i - off] ?? 0) : 0))
  );
  return sales90FromProfile(capZdSalesProfileSpikes(net));
}

/**
 * Górna granica tempa w trybie „trend”: sprzedaż z dwóch ostatnich okien profilu, liczona jak `sales90CappedFromProfile`
 * (prośby odjęte per okno — `prosbaByWindow` to te same trzy okna podłogi — i jednorazowy skok ścięty).
 */
export function sales60CappedFromProfile(
  windows: readonly number[] | null | undefined,
  prosbaByWindow?: readonly number[]
): number | null {
  if (!windows || windows.length < ZD_DEMAND_FLOOR_WINDOWS) return null;
  const off = windows.length - ZD_DEMAND_FLOOR_WINDOWS;
  const net = windows.map((x, i) =>
    Math.max(0, (Number(x) || 0) - (i >= off ? Math.max(0, prosbaByWindow?.[i - off] ?? 0) : 0))
  );
  return capZdSalesProfileSpikes(net)
    .slice(-ZD_DEMAND_CAP_WINDOWS)
    .reduce((a, x) => a + x, 0);
}

/** Pełny brak w oknie: tempo z tylu ostatnich okien profilu sprzed okna Kreatora. */
export const ZD_STOCKOUT_FALLBACK_WINDOWS = 3;

export type ZdStockoutFallbackMeta = {
  /** Tempo przyjęte z profilu, w sztukach na 30 dni. */
  rate30: number;
  /** Okna profilu, z których liczone (sprzed okna Kreatora). */
  windowsUsed: number;
};

/**
 * Towar bez stanu przez całe okno ma sprzedaż 0 → Subiekt daje cel 0 i radar mówi „bez sprzedaży”,
 * choć schodził do dnia, w którym się skończył. Gdy stan ≤ 0 i sprzedaż w oknie 0, tempo bierzemy
 * ze średniej ostatnich okien profilu sprzed okna Kreatora (bez okien nakładających się na okno).
 * Nic nie zmienia, gdy jest stan, jest sprzedaż albo profil też jest pusty.
 */
export function applyZdStockoutFallbackToLine<
  T extends { sprzedazOkres?: number | null; sprzedazDziennie?: number | null; celZapasu?: number | null; dostepne?: number | null },
>(
  line: T,
  windows: readonly number[] | null | undefined,
  input: { dniOkresu: number; dniZapasu: number; zapasMin: number }
): T & { stockoutFallback?: ZdStockoutFallbackMeta } {
  if (!windows || Math.max(0, Number(line.sprzedazOkres) || 0) > 0) return line;
  if ((Number(line.dostepne) || 0) > 0) return line;
  const p = ZD_SALES_PROFILE;
  const days = Math.max(1, input.dniOkresu);
  const overlap = Math.min(windows.length - 1, Math.max(1, Math.ceil(days / p.windowDays)));
  const prev = windows.slice(0, windows.length - overlap).map((x) => Math.max(0, Number(x) || 0));
  const used = prev.slice(-ZD_STOCKOUT_FALLBACK_WINDOWS);
  const sum = used.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return line;
  const rate = sum / (used.length * p.windowDays);
  return {
    ...line,
    sprzedazOkres: rate * days,
    sprzedazDziennie: rate,
    celZapasu: Math.round((rate * Math.max(1, input.dniZapasu) + Math.max(0, input.zapasMin)) * 1e6) / 1e6,
    stockoutFallback: { rate30: rate * p.windowDays, windowsUsed: used.length },
  };
}

/** Ile pozycji zmieniło wygładzenie w jednym Policz. */
export type ZdSalesSmoothingSummary = {
  spike: number;
  rare: number;
  prosba: number;
  /** Profil niedostępny (błąd Subiekta / bazy) — lista liczona bez wygładzenia. */
  failed: boolean;
};

export function formatZdSalesSmoothingSummary(s: ZdSalesSmoothingSummary): string {
  const parts = [
    s.spike > 0 ? `${s.spike} ${polishPluralWord(s.spike, "jednorazowy skok", "jednorazowe skoki", "jednorazowych skoków")}` : null,
    s.rare > 0 ? `${s.rare} ${polishPluralWord(s.rare, "towar z rzadką sprzedażą", "towary z rzadką sprzedażą", "towarów z rzadką sprzedażą")}` : null,
    s.prosba > 0 ? `${s.prosba} ${polishPluralWord(s.prosba, "towar ze sprzedażą pod prośby", "towary ze sprzedażą pod prośby", "towarów ze sprzedażą pod prośby")}` : null,
  ].filter(Boolean);
  if (parts.length === 0) {
    return s.failed ? "" : "W tym zakresie nie ma nietypowej sprzedaży - ilości bez zmian.";
  }
  return `Liczone z typowego miesiąca zamiast bieżącego okna: ${parts.join(", ")}. Szczegóły w podpowiedzi przy sprzedaży (znacznik pod nazwą).`;
}

/** Okna 30-dniowe kończące się `endDate` (włącznie), od najstarszego. */
export function zdSalesProfileWindows(endDate: string): Array<{ dataOd: string; dataDo: string }> {
  const p = ZD_SALES_PROFILE;
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const day = 24 * 60 * 60 * 1000;
  const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const out: Array<{ dataOd: string; dataDo: string }> = [];
  for (let i = p.windows - 1; i >= 0; i -= 1) {
    const to = end - i * p.windowDays * day;
    out.push({ dataOd: key(to - (p.windowDays - 1) * day), dataDo: key(to) });
  }
  return out;
}

/**
 * Sprzedaż pod klienta zwykle idzie kilka dni po dostawie prośby — okno liczy dostawy od 14 dni przed nim
 * do 3 dni przed jego końcem (dostarczone na końcu okna najczęściej sprzedają się już po nim).
 */
export const ZD_PROSBA_DELIVERY_LEAD_DAYS = 14;
export const ZD_PROSBA_DELIVERY_TAIL_DAYS = 3;

const shiftKey = (key: string, days: number) =>
  new Date(Date.parse(`${key}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Okna profilu do podłogi 90 d (od najstarszego) i zakres dat dostaw próśb każdego z nich. Te same przesunięcia
 * co dla okna Kreatora, ale bez nakładania: okno dostaje dostawy do 3 dni przed swoim końcem, następne od dnia
 * po tej granicy (prośba odjęta raz); najstarsze sięga 14 dni wstecz.
 */
export function zdProsbaFloorWindowRanges(endDate: string): Array<{ from: string; to: string }> {
  const w = zdSalesProfileWindows(endDate).slice(-ZD_DEMAND_FLOOR_WINDOWS);
  return w.map((x, k) => ({
    from: k === 0 ? shiftKey(x.dataOd, -ZD_PROSBA_DELIVERY_LEAD_DAYS) : shiftKey(w[k - 1]!.dataDo, 1 - ZD_PROSBA_DELIVERY_TAIL_DAYS),
    to: shiftKey(x.dataDo, -ZD_PROSBA_DELIVERY_TAIL_DAYS),
  }));
}

/** Sztuki próśb (dzień dostawy YYYY-MM-DD, sztuki) rozłożone na okna podłogi 90 d, od najstarszego. */
export function zdProsbaPiecesByFloorWindow(
  deliveries: Iterable<readonly [string, number]>,
  endDate: string
): number[] {
  const ranges = zdProsbaFloorWindowRanges(endDate);
  const out = ranges.map(() => 0);
  for (const [day, pieces] of deliveries) {
    const k = ranges.findIndex((r) => day >= r.from && day <= r.to);
    if (k >= 0 && pieces > 0) out[k] += pieces;
  }
  return out;
}

function fmt(n: number): string {
  return n.toLocaleString("pl-PL", { maximumFractionDigits: 1 });
}

/** Krótki opis do podpowiedzi (title) i znacznika. */
/** Jedno zdanie profilu („Jednorazowy skok: … zwykle ~…”) — nagłówek dymka z wykresem. */
export function formatZdSalesProfileHeadline(meta: ZdSalesProfileLineMeta): string {
  return (
    meta.kind === "spike"
      ? `Jednorazowy skok: ${fmt(meta.currentMonthly)} szt / 30 d, zwykle ~${fmt(meta.typicalMonthly)}.`
      : meta.kind === "rare"
        ? `Rzadka sprzedaż: w ${meta.activeWindows} z ${meta.windows.length} miesięcy - może kupowany pod zamówienie.`
        : meta.kind === "new"
          ? "Nowość - sprzedaż dopiero od ostatnich miesięcy."
          : meta.kind === "lumpy"
            ? `Sprzedaż falami: ${fmt(meta.currentMonthly)} szt / 30 d, takie miesiące już były (do ${fmt(Math.max(0, ...meta.windows.slice(0, -1)))}).`
          : meta.kind === "rising"
            ? `Wzrost sprzedaży: ${fmt(meta.currentMonthly)} szt / 30 d, wcześniej ~${fmt(meta.typicalMonthly)}.`
            : `Sprzedaż regularna (${meta.activeWindows} z ${meta.windows.length} miesięcy).`
  );
}

/** Dopiski profilu: prośby w oknie i wygładzenie (bez nagłówka i serii). */
export function formatZdSalesProfileNotes(meta: ZdSalesProfileLineMeta): string {
  const prosba =
    meta.prosbaPieces > 0 ? ` W oknie ${fmt(meta.prosbaPieces)} szt z zrealizowanych próśb.` : "";
  const applied = meta.applied
    ? ` Wygładzono: sprzedaż w oknie ${fmt(meta.rawSprzedazOkres)} → ${fmt(meta.rawSprzedazOkres * meta.factor)} szt.`
    : "";
  return `${prosba}${applied}`.trim();
}

export function formatZdSalesProfileHint(meta: ZdSalesProfileLineMeta): string {
  const series = meta.windows.map((x) => fmt(x)).join(" · ");
  const notes = formatZdSalesProfileNotes(meta);
  return `${formatZdSalesProfileHeadline(meta)}${notes ? ` ${notes}` : ""} Ostatnie 12 × 30 dni: ${series}.`;
}
