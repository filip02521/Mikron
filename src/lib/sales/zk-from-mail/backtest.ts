/**
 * Test wsteczny „ZK z maila” (plan, sekcja 12): ocena pozycji z analizy względem ZK/FS, które naprawdę powstały
 * w Subiekcie. Czysta logika — pobieranie maili i dokumentów jest w scripts/zk-mail-backtest.ts.
 *
 * Prawda ma szum: handlowiec zmienia zamówienie (kolor, rozmiar, gratisy) albo łączy kilka maili w jedno ZK.
 * Dlatego najważniejsze miary to „Pewne” błędne (musi być 0) i trafność pierwszej propozycji; pokrycie ZK jest pomocnicze.
 */

import type { MatchedZkLine } from "./match";

export type TruthLine = { towarId: number; symbol: string; nazwa: string; qty: number; service: boolean };
export type TruthDoc = { kind: "zk" | "fs"; id: number; number: string; date: string; ref: string; lines: TruthLine[] };

export type PositionOutcome = "pewne_ok" | "pewne_zle" | "pierwszy_ok" | "w_piatce" | "poza_propozycjami" | "brak";

export type ScoredPosition = {
  text: string;
  source: string;
  level: MatchedZkLine["level"];
  outcome: PositionOutcome;
  /** Ilość zgodna z dokumentem dla trafionego towaru; null = towar nietrafiony albo brak ilości w mailu. */
  qtyOk: boolean | null;
  clicks: number;
  reason: string;
  /** Towar z dokumentu, gdy był w propozycjach; inaczej pierwsza propozycja (do przeglądu błędów). */
  got: string;
};

export type MailScore = { positions: ScoredPosition[]; truthCount: number; truthCovered: number; clicks: number };

/** Stały podział korpusu: co trzeci mail (po skrócie nazwy) to część kontrolna — na niej nie stroimy reguł. */
export function backtestSplit(id: string): "strojenie" | "kontrola" {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 3 === 0 ? "kontrola" : "strojenie";
}

/** Numery zamówienia klienta z tematu i treści (PO105406, ZAM/12/2026, 24/2026/10/30) — szukane w nr oryg. i uwagach dokumentu. */
export function orderRefs(subject: string, text: string): string[] {
  const src = `${subject}\n${text}`;
  const refs = new Set<string>();
  for (const m of src.matchAll(/\b(PO\s?-?\d{4,})\b/gi)) refs.add(m[1]!.replace(/[\s-]/g, "").toUpperCase());
  for (const m of src.matchAll(/\b(ZAM[\s/-]?\d[\w/-]{2,})\b/gi)) refs.add(m[1]!.toUpperCase());
  for (const m of src.matchAll(/\b(\d{1,5}\/\d{4}\/\d{1,2}(?:\/\d{1,2})?)\b/g)) refs.add(m[1]!);
  return [...refs];
}

const MONTHS: Array<[RegExp, number]> = [
  [/^(sty|jan)/, 1], [/^(lut|feb)/, 2], [/^(mar)/, 3], [/^(kwi|apr)/, 4], [/^(maj|may)/, 5], [/^(cze|jun)/, 6],
  [/^(lip|jul)/, 7], [/^(sie|aug)/, 8], [/^(wrz|sep)/, 9], [/^(pa[źz]|oct|okt)/, 10], [/^(lis|nov)/, 11], [/^(gru|dec)/, 12],
];

/**
 * Daty z nagłówków przekazanych wiadomości („Date: wt., 27 paź 2026, 12:41”, „Wysłano: 6 listopada 2026”, „2026-10-27”).
 * Przekazany mail ma datę przekazania — ZK powstało przy dacie oryginału, więc okno szukania liczymy od tych dat.
 */
export function forwardedDates(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/^\s*\**(?:date|data|wysłano|sent)\**\s*:\s*(.+)$/gim)) {
    const v = m[1]!.toLowerCase();
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (iso) {
      out.add(`${iso[1]}-${iso[2]}-${iso[3]}`);
      continue;
    }
    const dm = /(\d{1,2})\.?\s+([a-ząćęłńóśźż]+)\.?\s+(\d{4})/.exec(v) ?? /([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(v);
    if (!dm) continue;
    const [day, word] = /^\d/.test(dm[1]!) ? [dm[1]!, dm[2]!] : [dm[2]!, dm[1]!];
    const month = MONTHS.find(([re]) => re.test(word))?.[1];
    if (month) out.add(`${dm[3]}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`);
  }
  return [...out].sort();
}

/** Data zdjęcia z nazwy pliku WhatsApp / aparatu („IMG-20261026-WA0003.jpg”, „20261026_101500.jpg”) — zdjęcia z WhatsApp nie mają nagłówków z datą. */
export function photoDateFromFilename(filename: string): string | null {
  const m = /(?:^|[^\d])(20\d{2})(\d{2})(\d{2})(?:[^\d]|$)/.exec(filename);
  if (!m) return null;
  const [mo, d] = [Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * Data zamówienia do szukania ZK: najnowsza data z nagłówków wątku (nie najgłębsza — stare cytaty z sierpnia
 * wskazywały sierpniowe ZK), zdjęcie: data z nazwy pliku, inaczej data wysłania maila.
 */
export function orderDate(opts: { sentDate: string; forwarded: string[]; photoDates: string[] }): string {
  const fwd = opts.forwarded.filter((d) => d <= opts.sentDate).sort();
  if (fwd.length) return fwd.at(-1)!;
  const photos = opts.photoDates.filter((d) => d <= opts.sentDate).sort();
  return photos.at(-1) ?? opts.sentDate;
}

const addDays = (iso: string, n: number) => new Date(new Date(`${iso.slice(0, 10)}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);

/**
 * Dokumenty prawdy. `primary`: z numerem zamówienia klienta, inaczej najwcześniejsze ZK klienta od dnia przed mailem
 * do 7 dni po (bez ZK — FS); z niego liczymy pokrycie. `docs`: primary + wszystkie ZK klienta z okna — duże zamówienie
 * bywa realizowane w kilku ZK (test 20.11: 54 pozycje laboratorium w trzech ZK), więc „Pewne” jest błędne dopiero,
 * gdy towaru nie ma w żadnym ZK klienta z tych dni. Nie wybieramy „najbardziej podobnego” dokumentu — to zawyżałoby wynik.
 */
export function pickTruthDocs(
  docs: TruthDoc[],
  opts: { refs: string[]; mailDate: string; lastDate?: string; window?: { from: string; to: string } }
): { docs: TruthDoc[]; primary: TruthDoc[]; by: "nr zamówienia" | "ZK z okna" | "FS z okna" | "brak" } {
  const refs = opts.refs.map((r) => r.toUpperCase().replace(/[\s-]/g, ""));
  const byRef = docs.filter((d) => refs.some((r) => d.ref.toUpperCase().replace(/[\s-]/g, "").includes(r)));
  // `window` — okno ZK bez numeru zamówienia (tryb cienia: od dnia maila, 3 dni); domyślnie jak w teście wstecznym.
  const from = opts.window?.from ?? addDays(opts.mailDate, -1);
  const to = opts.window?.to ?? addDays(opts.lastDate ?? opts.mailDate, 7);
  const inWindow = (d: TruthDoc) => d.date >= from && d.date <= to;
  const sorted = (kind: TruthDoc["kind"]) => docs.filter((d) => d.kind === kind && inWindow(d)).sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id);
  const windowZk = sorted("zk");
  const union = (primary: TruthDoc[]) => [...primary, ...windowZk.filter((d) => !primary.includes(d))];
  // ZK i FS z tym samym numerem to to samo zamówienie (FS = realizacja) — liczymy ZK, inaczej ilości się dublują.
  const refZk = byRef.filter((d) => d.kind === "zk");
  if (byRef.length) {
    const primary = refZk.length ? refZk : byRef;
    return { primary, docs: union(primary), by: "nr zamówienia" };
  }
  if (windowZk.length) return { primary: [windowZk[0]!], docs: windowZk, by: "ZK z okna" };
  const fs = sorted("fs")[0];
  return fs ? { primary: [fs], docs: [fs], by: "FS z okna" } : { primary: [], docs: [], by: "brak" };
}

/**
 * Szacunek kliknięć handlowca dla pozycji: pewne trafne 0, wybór z listy 1, szukanie 3 (wpisanie + wybór + sprawdzenie),
 * do tego 1 za poprawienie ilości. „Pewne” błędne liczy jak szukanie — ale to błąd jakości, nie koszt.
 */
function clicksFor(outcome: PositionOutcome, qtyOk: boolean | null): number {
  const base = { pewne_ok: 0, pierwszy_ok: 1, w_piatce: 1, pewne_zle: 3, poza_propozycjami: 3, brak: 3 }[outcome];
  return base + (qtyOk === false ? 1 : 0);
}

/**
 * Ocena pozycji względem `truth` (towar w którymkolwiek dokumencie); ilość zgodna, gdy któryś dokument ma tyle tego towaru;
 * pokrycie liczone z `primary` (domyślnie wszystkie).
 */
export function scoreMail(predicted: MatchedZkLine[], truth: TruthDoc[], primary: TruthDoc[] = truth): MailScore {
  const qtyByTowar = new Map<number, number[]>();
  const nameByTowar = new Map<number, string>();
  for (const d of truth) {
    const perDoc = new Map<number, number>();
    for (const l of d.lines) {
      if (l.service) continue;
      perDoc.set(l.towarId, (perDoc.get(l.towarId) ?? 0) + l.qty);
      nameByTowar.set(l.towarId, `${l.symbol} ${l.nazwa}`);
    }
    for (const [id, q] of perDoc) qtyByTowar.set(id, [...(qtyByTowar.get(id) ?? []), q]);
  }
  const primaryIds = new Set(primary.flatMap((d) => d.lines.filter((l) => !l.service).map((l) => l.towarId)));
  const covered = new Set<number>();
  const positions: ScoredPosition[] = predicted.map((l) => {
    const options = l.chosen ? [l.chosen] : l.candidates;
    const hitIdx = options.slice(0, 5).findIndex((o) => qtyByTowar.has(o.towarId));
    const hit = hitIdx >= 0 ? options[hitIdx]! : null;
    let outcome: PositionOutcome;
    if (l.level === "pewne") outcome = hit ? "pewne_ok" : "pewne_zle";
    else if (!options.length) outcome = "brak";
    else outcome = hitIdx === 0 ? "pierwszy_ok" : hit ? "w_piatce" : "poza_propozycjami";
    if (hit && primaryIds.has(hit.towarId)) covered.add(hit.towarId);
    const qtyOk = hit && l.quantity != null ? qtyByTowar.get(hit.towarId)!.some((q) => Math.abs(q - l.quantity!) < 1e-6) : null;
    const top = options[0];
    return {
      text: l.text,
      source: l.source ?? "treść",
      level: l.level,
      outcome,
      qtyOk,
      clicks: clicksFor(outcome, qtyOk),
      reason: l.reason,
      got: hit ? nameByTowar.get(hit.towarId)! : top ? `${top.symbol} ${top.nazwa}` : "—",
    };
  });
  return { positions, truthCount: primaryIds.size, truthCovered: covered.size, clicks: positions.reduce((s, p) => s + p.clicks, 0) };
}

/** Rozpoznanie klienta: „pewny_zly” musi być 0 (ZK na złego klienta); „nieznany” = brak prawdy (bez etykiety i bez potwierdzenia w ZK). */
export type ClientOutcome = "pewny_ok" | "pewny_zly" | "pierwszy_ok" | "w_podpowiedziach" | "brak" | "nieznany";

export function clientOutcome(auto: { chosenKh: number | null; candidateKh: number[] }, truthKh: number | null): ClientOutcome {
  if (truthKh == null) return "nieznany";
  if (auto.chosenKh != null) return auto.chosenKh === truthKh ? "pewny_ok" : "pewny_zly";
  const idx = auto.candidateKh.indexOf(truthKh);
  return idx === 0 ? "pierwszy_ok" : idx > 0 ? "w_podpowiedziach" : "brak";
}

export type BacktestMailResult = {
  file: string;
  split: "strojenie" | "kontrola";
  subject: string;
  client: string | null;
  truthBy: string;
  truthDocs: string[];
  /** Pominięty w liczeniu (np. zapytanie ofertowe, brak dokumentu) — z powodem. */
  skipped: string | null;
  /** Rozpoznanie klienta przez OnTime względem karty z etykiety albo potwierdzonej w ZK; brak = mail pominięty przed analizą. */
  clientCheck?: { outcome: ClientOutcome; reason: string };
  score: MailScore | null;
};

export type BacktestTotals = {
  mails: number;
  scored: number;
  positions: number;
  byOutcome: Record<PositionOutcome, number>;
  qtyChecked: number;
  qtyOk: number;
  truthCount: number;
  truthCovered: number;
  clicks: number;
};

const emptyOutcomes = (): Record<PositionOutcome, number> => ({ pewne_ok: 0, pewne_zle: 0, pierwszy_ok: 0, w_piatce: 0, poza_propozycjami: 0, brak: 0 });

export function backtestTotals(results: BacktestMailResult[], filter: (p: ScoredPosition) => boolean = () => true): BacktestTotals {
  const t: BacktestTotals = { mails: results.length, scored: 0, positions: 0, byOutcome: emptyOutcomes(), qtyChecked: 0, qtyOk: 0, truthCount: 0, truthCovered: 0, clicks: 0 };
  for (const r of results) {
    if (!r.score) continue;
    t.scored++;
    t.truthCount += r.score.truthCount;
    t.truthCovered += r.score.truthCovered;
    for (const p of r.score.positions.filter(filter)) {
      t.positions++;
      t.byOutcome[p.outcome]++;
      t.clicks += p.clicks;
      if (p.qtyOk != null) {
        t.qtyChecked++;
        if (p.qtyOk) t.qtyOk++;
      }
    }
  }
  return t;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

/** Rodzaj źródła pozycji do raportu: treść maila, PDF, zdjęcie. */
export const sourceKind = (p: ScoredPosition) => (p.source.startsWith("PDF") ? "PDF" : p.source.startsWith("Zdjęcie") ? "zdjęcie" : "treść");

function totalsRow(label: string, t: BacktestTotals): string {
  const o = t.byOutcome;
  return `| ${label} | ${t.positions} | ${o.pewne_ok} | **${o.pewne_zle}** | ${pct(o.pewne_ok + o.pierwszy_ok, t.positions)} | ${pct(o.pewne_ok + o.pierwszy_ok + o.w_piatce, t.positions)} | ${o.poza_propozycjami + o.brak} | ${pct(t.qtyOk, t.qtyChecked)} | ${t.positions ? (t.clicks / t.positions).toFixed(1) : "—"} |`;
}

export function backtestMarkdown(results: BacktestMailResult[], meta: { date: string; images: boolean }): string {
  const head =
    "| Zakres | Pozycje | Pewne trafne | Pewne błędne | Właściwy pierwszy | W pierwszej piątce | Poza propozycjami / brak | Ilość zgodna | Kliknięć na pozycję |\n|---|---|---|---|---|---|---|---|---|";
  const rows: string[] = [];
  for (const split of ["strojenie", "kontrola"] as const) rows.push(totalsRow(split, backtestTotals(results.filter((r) => r.split === split))));
  for (const kind of ["treść", "PDF", "zdjęcie"]) rows.push(totalsRow(`źródło: ${kind}`, backtestTotals(results, (p) => sourceKind(p) === kind)));
  rows.push(totalsRow("razem", backtestTotals(results)));
  const all = backtestTotals(results);
  const skipped = results.filter((r) => r.skipped);
  const errors = results.flatMap((r) => (r.score?.positions ?? []).filter((p) => p.outcome !== "pewne_ok" && p.outcome !== "pierwszy_ok").map((p) => ({ r, p })));
  const checks = results.filter((r) => r.clientCheck && r.clientCheck.outcome !== "nieznany").map((r) => r.clientCheck!);
  const count = (o: ClientOutcome) => checks.filter((c) => c.outcome === o).length;
  const lines = [
    `# Test wsteczny ZK z maila — ${meta.date}`,
    "",
    `Maile: ${results.length}, ocenione: ${all.scored}, pominięte: ${skipped.length}. Zdjęcia czytane przez AI: ${meta.images ? "tak" : "nie"}.`,
    `Pokrycie dokumentów (pozycje ZK znalezione w propozycjach): ${all.truthCovered} z ${all.truthCount} (${pct(all.truthCovered, all.truthCount)}) — pomocniczo, ZK bywa łączone z kilku maili.`,
    "",
    head,
    ...rows,
    "",
    "## Klient",
    "",
    `Maile z ustaloną kartą klienta: ${checks.length}. Pewny trafny: ${count("pewny_ok")}, **pewny błędny: ${count("pewny_zly")}**, właściwy pierwszy w podpowiedziach: ${count("pierwszy_ok")}, dalej w podpowiedziach: ${count("w_podpowiedziach")}, brak: ${count("brak")}.`,
    ...results
      .filter((r) => r.clientCheck && !["pewny_ok", "nieznany"].includes(r.clientCheck.outcome))
      .map((r) => `- [${r.split}] ${r.subject.slice(0, 60)} · ${r.clientCheck!.outcome} (${r.clientCheck!.reason})`),
    "",
    "## Pominięte",
    ...(skipped.length ? skipped.map((r) => `- ${r.file}: ${r.skipped}`) : ["- brak"]),
    "",
    "## Pozycje do przejrzenia (nie pewne trafne i nie właściwy pierwszy)",
    ...(errors.length
      ? errors.map(({ r, p }) => `- [${r.split}] ${r.file} · ${sourceKind(p)} · ${p.outcome} · „${p.text.slice(0, 90)}” → ${p.got} (${p.reason})`)
      : ["- brak"]),
  ];
  return lines.join("\n");
}
