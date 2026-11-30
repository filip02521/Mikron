/**
 * Tryb cienia — czysta logika (docs/plans/zk-z-maila-gmail.md, sekcja 13).
 * OnTime zapisuje swoją analizę maila, po fakcie paruje ją z ZK handlowca i uczy się tylko z jednoznacznych par:
 * adres maila → karta klienta oraz tekst klienta → towar. „Pewne” z nauki dopiero po 2 potwierdzeniach przy zerze
 * sprzeczności — jedna obserwacja tylko przesuwa towar na górę listy.
 */

import { foldSearchText } from "@/lib/search/keywords";
import { nameAgrees } from "./code-match";
import type { MatchedZkClient, MatchedZkLine, ZkClientOption, ZkProductOption } from "./match";
import type { TruthLine } from "./backtest";

/** Ile potwierdzeń (przy zerze sprzeczności) daje „Pewne” z nauki. */
export const SHADOW_SURE_CONFIRMATIONS = 2;

/** Pozycja z analizy zapisana w cieniu — bez treści maila, tylko to, co potrzebne do oceny i nauki. */
export type ShadowLine = {
  text: string;
  key: string | null;
  quantity: number | null;
  level: MatchedZkLine["level"];
  chosen: ZkProductOption | null;
  candidates: ZkProductOption[];
  reason: string;
  source?: string;
  fromImage?: boolean;
  name?: string;
};

function normalizeName(name: string): string {
  return foldSearchText(name)
    .toLowerCase()
    .replace(/[^a-z0-9/,.+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Klucz nauki linii: kod klienta albo symbol z maila (z wariantem, gdy linia rozwinięta), inaczej znormalizowana nazwa,
 * a bez nazwy — rdzenie słów. Za krótka nazwa (< 6 znaków) nie jest kluczem — zbyt ogólna, żeby się na niej uczyć.
 */
export function shadowLineKey(
  line: { codes?: string[]; symbols?: string[]; name?: string; nameStems?: string[] },
  variant?: string | null
): string | null {
  const suffix = variant ? `|${variant.toLowerCase()}` : "";
  const code = (line.codes?.[0] ?? line.symbols?.[0])?.trim().toLowerCase();
  if (code) return `k:${code}${suffix}`;
  const name = normalizeName(line.name || [...(line.nameStems ?? [])].sort().join(" "));
  return name.length >= 6 ? `n:${name}${suffix}` : null;
}

export function toShadowLines(lines: MatchedZkLine[]): ShadowLine[] {
  return lines.map((l) => ({
    text: l.text.slice(0, 300),
    key: l.key ?? null,
    quantity: l.quantity,
    level: l.level,
    chosen: l.chosen,
    candidates: l.candidates.slice(0, 5),
    reason: l.reason,
    ...(l.source ? { source: l.source } : {}),
    ...(l.fromImage ? { fromImage: true } : {}),
    ...(l.name ? { name: l.name.slice(0, 200) } : {}),
  }));
}

/** Zapisana pozycja z powrotem w kształcie do oceny (scoreMail). */
export function shadowToMatched(lines: ShadowLine[]): MatchedZkLine[] {
  return lines.map((l) => ({ text: l.text, quantity: l.quantity, level: l.level, chosen: l.chosen, candidates: l.candidates, reason: l.reason, ...(l.source ? { source: l.source } : {}), ...(l.fromImage ? { fromImage: true } : {}) }));
}

export type ShadowPair = { key: string; tw: { id: number; symbol: string; nazwa: string } };

/**
 * Jednoznaczne pary „linia maila → pozycja ZK” do nauki:
 * 1. dokładnie jedna z propozycji OnTime (wybrany + 5 kandydatów) jest w ZK, albo
 * 2. żadna nie jest, ale w ZK jest dokładnie jedna wolna pozycja z tą samą ilością i zgodną nazwą.
 * Pozycja ZK przypisana do dwóch linii — obie odpadają. Zdjęcia (odczyt AI) i linie bez klucza — pomijane.
 */
export function pairShadowLines(lines: ShadowLine[], zkLines: TruthLine[]): ShadowPair[] {
  const goods = zkLines.filter((z) => !z.service);
  const byId = new Map(goods.map((z) => [z.towarId, z]));
  const proposals: Array<{ key: string; towarId: number }> = [];
  const unresolved: ShadowLine[] = [];
  for (const l of lines) {
    if (!l.key || l.fromImage) continue;
    const options = [...(l.chosen ? [l.chosen] : []), ...l.candidates].slice(0, 6);
    const hits = [...new Set(options.map((o) => o.towarId).filter((id) => byId.has(id)))];
    if (hits.length === 1) proposals.push({ key: l.key, towarId: hits[0]! });
    else if (hits.length === 0) unresolved.push(l);
  }
  const claimed = new Set(proposals.map((p) => p.towarId));
  for (const l of unresolved) {
    const free = goods.filter((z) => !claimed.has(z.towarId) && l.quantity != null && Math.abs(z.qty - l.quantity) < 1e-6 && nameAgrees(l.name ?? l.text, z.nazwa));
    if (free.length === 1) proposals.push({ key: l.key!, towarId: free[0]!.towarId });
  }
  const count = new Map<number, number>();
  for (const p of proposals) count.set(p.towarId, (count.get(p.towarId) ?? 0) + 1);
  return proposals
    .filter((p) => count.get(p.towarId) === 1)
    .map((p) => {
      const z = byId.get(p.towarId)!;
      return { key: p.key, tw: { id: z.towarId, symbol: z.symbol, nazwa: z.nazwa } };
    });
}

/** Wiersz nauki (adres → karta albo tekst → towar). */
export type LearnedRow = { confirmations: number; contradictions: number };

/** Nauka mówi „pewne” tylko przy co najmniej 2 potwierdzeniach i zerze sprzeczności. */
export function learnedIsSure(row: LearnedRow | null | undefined): boolean {
  return Boolean(row && row.confirmations >= SHADOW_SURE_CONFIRMATIONS && row.contradictions === 0);
}

/** Klient z nauki jako opcja wyboru (dane karty zapisane przy nauce). */
export type LearnedClient = LearnedRow & { option: ZkClientOption };
/** Towar z nauki jako opcja wyboru. */
export type LearnedProduct = LearnedRow & { option: ZkProductOption };

const times = (n: number) => `${n} ${n === 1 ? "raz" : "razy"}`;
const withFirst = <T extends { khId: number } | { towarId: number }>(first: T, rest: T[], id: (x: T) => number): T[] => [first, ...rest.filter((x) => id(x) !== id(first))];

/**
 * Nauka adres → karta nakłada się na wynik rozpoznania klienta:
 * pewna (≥2, bez sprzeczności) daje „Pewne” albo — gdy karta z adresu wskazuje inną — „Do sprawdzenia” z nauczoną pierwszą;
 * jedno potwierdzenie stawia kartę na pierwszym miejscu; ze sprzecznością tylko dołącza do podpowiedzi.
 */
export function applyLearnedClient(client: MatchedZkClient, learned: LearnedClient[]): MatchedZkClient {
  const best = learned[0];
  if (!best) return client;
  const khOf = (c: ZkClientOption) => c.khId;
  const current = client.chosen ? [client.chosen, ...client.candidates] : client.candidates;
  const known = current.find((c) => c.khId === best.option.khId);
  const option = known ? { ...best.option, ...known } : best.option;
  const why = `ZK po mailach z tego adresu: ${times(best.confirmations)} na tę kartę`;
  if (learnedIsSure(best)) {
    if (client.level === "pewne" && client.chosen?.khId === option.khId) return client;
    if (client.level === "pewne" && client.chosen) {
      return { level: "do_sprawdzenia", chosen: null, candidates: withFirst(option, current, khOf), reason: `${why}, a adres jest na innej karcie — sprawdź` };
    }
    return { level: "pewne", chosen: option, candidates: [], reason: why };
  }
  if (client.level === "pewne") return client;
  if (best.contradictions > 0) return { ...client, candidates: known ? current : [...current, option] };
  return { ...client, candidates: withFirst(option, current, khOf), reason: `${client.reason}; pierwsza: ${why}` };
}

/**
 * Nauka tekst → towar dla jednej pozycji. `clientSure` — klient rozpoznany na pewno (inaczej nauka nie daje „Pewne”).
 * Zdjęcia nigdy nie dostają „Pewne”. Gdy pewne dopasowanie po kodzie wskazuje inny towar niż nauka — „Do sprawdzenia”.
 */
export function applyLearnedLine(line: MatchedZkLine, alias: LearnedProduct | null, clientSure: boolean): MatchedZkLine {
  if (!alias) return line;
  const idOf = (p: ZkProductOption) => p.towarId;
  const options = line.chosen ? [line.chosen, ...line.candidates] : line.candidates;
  const why = `klient zamawiał to tym tekstem: ${times(alias.confirmations)}`;
  if (line.chosen?.towarId === alias.option.towarId) return line;
  const sure = learnedIsSure(alias) && clientSure && !line.fromImage;
  if (line.level === "pewne" && line.chosen) {
    if (alias.contradictions > 0) return line;
    const ordered = sure ? withFirst(alias.option, options, idOf) : [line.chosen, alias.option, ...line.candidates.filter((c) => c.towarId !== alias.option.towarId)];
    return { ...line, level: "do_sprawdzenia", chosen: null, candidates: ordered.slice(0, 5), reason: `${line.reason}, ale ${why} inny towar — sprawdź` };
  }
  if (sure) return { ...line, level: "pewne", chosen: alias.option, candidates: [], reason: why };
  if (alias.contradictions > 0) {
    return options.some((o) => o.towarId === alias.option.towarId) ? line : { ...line, candidates: [...line.candidates, alias.option].slice(0, 6) };
  }
  return { ...line, candidates: withFirst(alias.option, line.candidates, idOf).slice(0, 6), reason: `${line.reason}; pierwszy: ${why}` };
}

/** Skrzynki Gmail w pilotażu cienia (ZK_MAIL_SHADOW_GMAILS, po przecinku) — tylko te OnTime czyta sam. */
export function shadowGmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return String(env.ZK_MAIL_SHADOW_GMAILS ?? "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@"));
}

/** Klucz adresu do nauki klienta: adres e-mail małymi literami; adresy Mikranu i puste — brak. */
export function shadowSenderKey(email: string | null | undefined): string | null {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@") || /@mikran\.(pl|com)$/.test(e)) return null;
  return e;
}
