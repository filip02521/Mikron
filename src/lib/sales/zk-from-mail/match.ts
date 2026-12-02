/**
 * Dopasowanie przeczytanego maila do Subiekta: klient i towary z miarą pewności.
 * Zasada: `towarId` / `kh_Id` jest wybrany sam tylko przy dopasowaniu jednoznacznym (symbol z maila,
 * adres e-mail lub NIP z karty). W pozostałych przypadkach są kandydaci, a wybiera handlowiec.
 * Wyszukiwanie wstrzykiwane (`deps`) — testy bez sieci, serwer z hostem ZK.
 */

import { foldSearchText } from "@/lib/search/keywords";
import type { SubiektKontrahent, SubiektProduct } from "@/lib/subiekt/types";
import type { ParsedMail, ParsedMailLine } from "./parse";
import { applyLearnedClient, applyLearnedLine, shadowLineKey, shadowSenderKey, type LearnedClient, type LearnedProduct } from "./shadow";
import { labelMatches, nameAgrees, productsForCode, siblingsWith, variantConflict, variantKindsMissingInMail, variantTokens } from "./code-match";

export type MatchLevel = "pewne" | "do_sprawdzenia" | "brak";

export type ZkProductOption = { towarId: number; symbol: string; nazwa: string };
export type ZkClientOption = {
  khId: number;
  nazwa: string;
  nip: string;
  miejscowosc: string;
  email: string;
  /** Data ostatniego dokumentu sprzedaży z roku (RRRR-MM-DD), null = brak; undefined = nie sprawdzano. */
  lastDocDate?: string | null;
  /** Skrót z kartoteki, gdy inny niż pełna nazwa („Fjordent Grecja” przy pełnej nazwie spółki). */
  skrot?: string;
};

export type MatchedZkLine = {
  text: string;
  quantity: number | null;
  level: MatchLevel;
  /** Ustawione tylko przy `pewne`. */
  chosen: ZkProductOption | null;
  candidates: ZkProductOption[];
  /** Skąd pewność albo dlaczego jej brak — krótko, dla handlowca. */
  reason: string;
  /** Załącznik, z którego pochodzi pozycja („PDF: PO123.pdf”, „Zdjęcie: IMG_1.jpg”); brak = treść maila. */
  source?: string;
  fromImage?: boolean;
  /** Nazwa z maila bez ilości i kodów (do kontroli zgodności nazwy przy nauce). */
  name?: string;
  /** Klucz nauki trybu cienia (shadowLineKey): kod klienta, symbol albo rdzenie nazwy; null = linia za ogólna. */
  key?: string | null;
};

export type MatchedZkClient = {
  level: MatchLevel;
  chosen: ZkClientOption | null;
  candidates: ZkClientOption[];
  reason: string;
};

export type ZkMailMatch = { client: MatchedZkClient; lines: MatchedZkLine[] };

export type ZkMatchDeps = {
  searchProducts(params: { symbol?: string; search?: string; pageSize: number }): Promise<SubiektProduct[]>;
  searchClients(params: { search: string; pageSize: number }): Promise<SubiektKontrahent[]>;
  /** Data (RRRR-MM-DD) ostatniego dokumentu sprzedaży klienta z ostatniego roku; null = brak. Bez tej zależności karty zostają w kolejności wyszukiwarki. */
  clientLastDocDate?(khId: number): Promise<string | null>;
  /** Tryb cienia: karty nauczone dla adresu nadawcy (najlepiej potwierdzona pierwsza). */
  learnedClients?(senderKey: string): Promise<LearnedClient[]>;
  /** Tryb cienia: towar nauczony dla klucza linii u klienta. */
  learnedAlias?(khId: number, key: string): Promise<LearnedProduct | null>;
};

/** Kraj po angielsku w treści klienta eksportowego („send to GREECE”) → nazwa po polsku jak na kartach („… Grecja”). */
const COUNTRY_PL: Record<string, string> = {
  greece: "Grecja", germany: "Niemcy", sweden: "Szwecja", norway: "Norwegia", denmark: "Dania", finland: "Finlandia",
  ukraine: "Ukraina", czechia: "Czechy", slovakia: "Słowacja", lithuania: "Litwa", latvia: "Łotwa", estonia: "Estonia",
  france: "Francja", italy: "Włochy", spain: "Hiszpania", netherlands: "Holandia", belgium: "Belgia", austria: "Austria",
  switzerland: "Szwajcaria", cyprus: "Cypr", romania: "Rumunia", hungary: "Węgry", bulgaria: "Bułgaria", croatia: "Chorwacja",
};

/** Karta oznaczona jako nieużywana („Jan Testowy (nie pisz tu)”) — nigdy pierwsza. */
const STALE_CARD_RE = /nie\s+pisz|nie\s+używać|nie\s+uzywac|nieaktywn|stara\s+karta|zamknięt|duplikat/i;

/**
 * Kilka kart pasuje (ten sam NIP, adres, domena): pierwsza karta z najświeższym dokumentem, karty „nie pisz tu” na końcu.
 * `onlyActive` — dokładnie jedna nieoznaczona karta ma dokumenty z ostatniego roku (pozostałe żadnych).
 */
async function rankCards(cards: SubiektKontrahent[], deps: ZkMatchDeps): Promise<{ ranked: ZkClientOption[]; onlyActive: ZkClientOption | null }> {
  const unique = cards.filter((k, i) => cards.findIndex((x) => x.kh_Id === k.kh_Id) === i);
  const dates = await Promise.all(unique.map((k) => (deps.clientLastDocDate ? deps.clientLastDocDate(k.kh_Id).catch(() => null) : Promise.resolve(null))));
  const scored = unique.map((k, i) => ({ k, date: dates[i] ?? "", stale: STALE_CARD_RE.test(`${k.adr_Nazwa ?? ""} ${k.adr_NazwaPelna ?? ""}`) }));
  scored.sort((a, b) => Number(a.stale) - Number(b.stale) || b.date.localeCompare(a.date));
  const option = (s: (typeof scored)[number]): ZkClientOption => ({ ...toClientOption(s.k), ...(deps.clientLastDocDate ? { lastDocDate: s.date || null } : {}) });
  const active = scored.filter((s) => s.date && !s.stale);
  return { ranked: scored.map(option), onlyActive: deps.clientLastDocDate && active.length === 1 ? option(active[0]!) : null };
}

export const ZK_MATCH_MAX_CANDIDATES = 5;
/** Po rozwinięciu wariantów (macierz zębów potrafi dać ponad 100) — dalej handlowiec dopisuje ręcznie. */
export const ZK_MATCH_MAX_POSITIONS = 120;

/** Darmowe skrzynki — domena nie wskazuje firmy. */
const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "wp.pl", "o2.pl", "onet.pl", "onet.eu", "op.pl", "interia.pl", "interia.eu", "poczta.fm",
  "tlen.pl", "gazeta.pl", "vp.pl", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com",
  "me.com", "proton.me", "protonmail.com", "buziaczek.pl", "autograf.pl", "go2.pl",
]);

const clean = (v: unknown) => String(v ?? "").trim();

export function toProductOption(p: SubiektProduct): ZkProductOption {
  return { towarId: p.tw_Id, symbol: clean(p.tw_Symbol), nazwa: clean(p.tw_Nazwa) };
}

export function toClientOption(k: SubiektKontrahent): ZkClientOption {
  return {
    khId: k.kh_Id,
    nazwa: clean(k.adr_NazwaPelna) || clean(k.adr_Nazwa) || clean(k.kh_Symbol),
    ...(clean(k.adr_NazwaPelna) && clean(k.adr_Nazwa) && clean(k.adr_Nazwa).toLowerCase() !== clean(k.adr_NazwaPelna).toLowerCase() ? { skrot: clean(k.adr_Nazwa) } : {}),
    nip: clean(k.adr_NIP),
    miejscowosc: clean(k.adr_Miejscowosc),
    email: clean(k.kh_EMail).toLowerCase(),
  };
}

const isActive = (p: SubiektProduct) => !p.tw_Zablokowany;

/** Karta ma ten adres — pole bywa listą („a@x.pl; b@y.pl”), więc porównujemy każdy adres osobno. */
export function cardHasEmail(k: Pick<SubiektKontrahent, "kh_EMail">, email: string): boolean {
  const want = email.trim().toLowerCase();
  return Boolean(want) && clean(k.kh_EMail).toLowerCase().split(/[\s,;]+/).includes(want);
}

/** Ile krótkich kodów z linii ma towar: „+bf” jako „+BF”/„BF+”, wymiar „20/0,3” jako podciąg, „4B” jako całe słowo. */
function hintHits(p: SubiektProduct, hints: string[]): number {
  const name = foldSearchText(`${p.tw_Nazwa ?? ""} ${p.tw_Symbol ?? ""}`);
  const words = new Set(name.split(/[^\p{L}\d]+/u));
  return hints.filter((h) => {
    if (/^\+[a-z]+$/.test(h)) return name.includes(h) || name.includes(`${h.slice(1)}+`);
    return /[^\p{L}\d]/u.test(h) ? name.includes(foldSearchText(h)) : words.has(foldSearchText(h));
  }).length;
}

function rankByStems(products: SubiektProduct[], stems: string[], hints: string[] = [], lineText = ""): SubiektProduct[] {
  const folded = stems.map(foldSearchText);
  const lineWords = new Set(foldSearchText(lineText).split(/[^\p{L}\d]+/u).filter((w) => w.length >= 2));
  const score = (p: SubiektProduct) => {
    const name = foldSearchText(`${p.tw_Nazwa ?? ""} ${p.tw_Symbol ?? ""}`);
    const words = new Set(name.split(/[^\p{L}\d]+/u));
    // Kod jako całe słowo („4B”) waży więcej niż rdzeń — odróżnia Form 4B od Form 3B.
    const main = folded.filter((s) => name.includes(s)).length + 2 * hintHits(p, hints);
    // Remis rozstrzygają całe słowa linii („3L”, „5szt”); towar „wycofane” na koniec.
    const tie = [...words].filter((w) => lineWords.has(w)).length / 100 - (words.has("wycofane") ? 1 : 0);
    return main + tie;
  };
  return [...products].sort((a, b) => score(b) - score(a));
}

/** Słowa i liczby osobno („0,17mm” → 0, 17, mm) — do porównania linii z nazwą towaru. */
function lineTokens(text: string): Set<string> {
  return new Set(
    foldSearchText(text)
      .replace(/(\d)(\p{L})/gu, "$1 $2")
      .replace(/(\p{L})(\d)/gu, "$1 $2")
      .split(/[^\p{L}\d]+/u)
      .filter(Boolean)
  );
}

function uniqueById(products: SubiektProduct[]): SubiektProduct[] {
  const seen = new Set<number>();
  return products.filter((p) => (seen.has(p.tw_Id) ? false : (seen.add(p.tw_Id), true)));
}

/**
 * Kolejne zapytania po nazwie: od najwęższego. Zdjęcie pierwszego słowa łapie dopiski przed nazwą
 * („Pracownia: wiertła…”). Najwyżej 4 zapytania na linię.
 */
export function nameQueries(stems: string[]): string[][] {
  const windows = [stems.slice(0, 3), stems.slice(1, 4), stems.slice(0, 2), stems.slice(1, 3)];
  const seen = new Set<string>();
  return windows.filter((w) => w.length > 0 && !seen.has(w.join(" ")) && (seen.add(w.join(" ")), true));
}

export async function matchZkLine(
  line: ParsedMailLine,
  deps: ZkMatchDeps,
  opts: { variantLabel?: string | null } = {}
): Promise<MatchedZkLine> {
  const label = opts.variantLabel ?? null;
  const base = {
    text: label ? `${line.text} → ${label}` : line.text,
    quantity: line.quantity,
    ...(line.source ? { source: line.source } : {}),
    ...(line.fromImage ? { fromImage: true } : {}),
    ...(line.name ? { name: label ? `${line.name} ${label}` : line.name } : {}),
    key: shadowLineKey(line, label),
  };
  /** Nazwa z maila (bez ilości i kodów) — do kontroli, czy towar z kodu to ten sam towar. */
  const mailName = [line.name || line.text, label].filter(Boolean).join(" ");
  const pewne = (p: SubiektProduct, reason: string): MatchedZkLine => ({ ...base, level: "pewne", chosen: toProductOption(p), candidates: [], reason });
  const leading: SubiektProduct[] = [];
  const trailing: SubiektProduct[] = [];
  let codeReason: string | null = null;
  const unknownCodes: string[] = [];

  // 1. Kod klienta: PLU/EAN, symbol, kod sklepu z opcją — „pewne” tylko z nazwą zgodną z mailem i bez sprzecznego wariantu.
  for (const code of line.codes ?? []) {
    const hits = await productsForCode(code, deps.searchProducts);
    if (!hits.length) {
      unknownCodes.push(code);
      if (!codeReason || unknownCodes.length > 1) {
        codeReason = unknownCodes.length > 1 ? `kodów ${unknownCodes.join(", ")} nie ma w Subiekcie` : `kodu ${code} nie ma w Subiekcie`;
      }
      continue;
    }
    const agreeing = hits.filter((h) => nameAgrees(mailName, String(h.product.tw_Nazwa ?? "")));
    if (!agreeing.length) {
      trailing.push(...hits.map((h) => h.product));
      codeReason = `kod ${code} wskazuje „${clean(hits[0]!.product.tw_Nazwa)}” - inna nazwa niż w mailu`;
      continue;
    }
    const { product: anchor, via } = agreeing[0]!;
    const shopOption = via === "kod sklepu";
    if (label) {
      if (!shopOption && agreeing.length === 1 && labelMatches(label, anchor)) return pewne(anchor, `kod ${code} + wariant ${label}`);
      const sibs = await siblingsWith(anchor, (p) => labelMatches(label, p), deps.searchProducts, label);
      leading.push(...sibs, anchor);
      codeReason = `kod ${code} → ${clean(anchor.tw_Symbol)}, w mailu wariant ${label} - sprawdź`;
      break;
    }
    const conflict = variantConflict(mailName, String(anchor.tw_Nazwa ?? ""));
    if (shopOption || conflict.length) {
      const want = (p: SubiektProduct) => conflict.every((t) => labelMatches(t.value, p));
      const sibs = await siblingsWith(anchor, want, deps.searchProducts, conflict[0]?.kind === "color" ? null : (conflict[0]?.value ?? null));
      // Kod sklepu bez sprzeczności: wariant zgodny z kolorem/odcieniem z maila na górę (sam towar z kodu też może nim być).
      const mailVariants = variantTokens(mailName).filter((t) => t.kind === "color" || t.kind === "shade" || t.kind === "nr");
      const fits = (p: SubiektProduct) => mailVariants.filter((t) => labelMatches(t.value, p)).length;
      const family = [...sibs, anchor];
      leading.push(...(shopOption && !conflict.length ? [...family].sort((a, b) => fits(b) - fits(a)) : family));
      codeReason = shopOption
        ? `kod sklepu ${code} - wybierz wariant`
        : `kod ${code} → „${clean(anchor.tw_Nazwa)}”, w mailu ${conflict.map((t) => (t.kind === "pack" ? `opakowanie ${t.value} szt.` : t.kind === "nr" ? `nr ${t.value}` : t.value)).join(", ")} - sprawdź`;
      break;
    }
    // Kod rodziny bez wariantu w mailu („EVE Acryl … gumki” → jeden kolor z kilku): wybór zostaje przy handlowcu.
    const missing = variantKindsMissingInMail(mailName, String(anchor.tw_Nazwa ?? ""));
    if (agreeing.length === 1 && missing.length) {
      const sibs = await siblingsWith(anchor, () => true, deps.searchProducts);
      if (sibs.length) {
        leading.push(anchor, ...sibs);
        codeReason = `kod ${code} to rodzina - w mailu bez wariantu (${missing.map((k) => ({ color: "kolor", shade: "odcień", nr: "numer" })[k as "color"]).join(", ")}), sprawdź`;
        break;
      }
    }
    if (agreeing.length === 1) return pewne(anchor, `kod ${code} (${via}) zgodny z nazwą`);
    leading.push(...agreeing.map((h) => h.product));
    codeReason = `kod ${code} pasuje do kilku towarów`;
    break;
  }

  // 2. Symbol z treści — jednoznaczny i zgodny z nazwą = pewne.
  const fuzzy: SubiektProduct[] = [];
  let symbolFound = false;
  for (const symbol of line.symbols) {
    const hits = (await deps.searchProducts({ symbol, pageSize: 10 })).filter(isActive);
    const exact = hits.filter((p) => foldSearchText(p.tw_Symbol) === foldSearchText(symbol));
    if (exact.length === 1 && !leading.length && nameAgrees(mailName.replace(symbol, " "), String(exact[0]!.tw_Nazwa ?? ""))) {
      return pewne(exact[0]!, `symbol ${symbol} z maila`);
    }
    if (exact.length) symbolFound = true;
    fuzzy.push(...exact, ...hits);
    if (exact.length === 0) {
      fuzzy.push(...(await deps.searchProducts({ search: symbol, pageSize: ZK_MATCH_MAX_CANDIDATES })).filter(isActive));
    }
  }

  // 3. Po nazwie — tylko kandydaci; wariant z maila (etykieta) przesuwa pasujące na górę.
  if (line.nameStems.length > 0) {
    let hits: SubiektProduct[] = [];
    // Krótki kod + słowo z nazwy („W20 motyl”): w Subiekcie nazwa bywa inna („Motyl Wiertło … W20”), kod ten sam.
    for (const hint of line.hints.filter((h) => !/^[a-d][1-4]$/.test(h) && !h.startsWith("+")).slice(0, 2)) {
      for (const stem of line.nameStems.slice(0, 3)) {
        const found = (await deps.searchProducts({ search: `${hint} ${stem}`, pageSize: 20 })).filter(isActive);
        if (found.length) {
          hits = uniqueById([...hits, ...found]);
          break;
        }
      }
    }
    for (const words of nameQueries(line.nameStems)) {
      const found = (await deps.searchProducts({ search: words.join(" "), pageSize: 20 })).filter(isActive);
      if (found.length > 0) {
        hits = uniqueById([...hits, ...found]);
        break;
      }
    }
    // Odmiana w mailu inna niż w Subiekcie („Worki” / „Worek”): krótsze rdzenie, też para bez środkowego słowa.
    // Tylko kandydaci do sprawdzenia — krótki rdzeń nigdy nie daje „pewne”.
    // Zbieramy trafienia wszystkich krótkich zapytań: „work renf” łapie „working”, dopiero „wor renf” — „Worek”.
    // Ranking niżej wybiera; to ścieżka rzadka (pełne rdzenie nic nie dały), najwyżej 10 zapytań.
    if (hits.length === 0) {
      const tried = new Set<string>();
      for (const len of [4, 3]) {
        const short = line.nameStems.map((s) => s.slice(0, len));
        for (const words of [...nameQueries(short), short.length >= 3 ? [short[0]!, short[2]!] : []]) {
          const q = words.join(" ");
          if (!q || tried.has(q)) continue;
          tried.add(q);
          hits = uniqueById([...hits, ...(await deps.searchProducts({ search: q, pageSize: 20 })).filter(isActive)]);
        }
      }
    }
    const ranked = rankByStems(hits, line.nameStems, line.hints, line.text);
    fuzzy.push(...(label ? [...ranked.filter((p) => labelMatches(label, p)), ...ranked.filter((p) => !labelMatches(label, p))] : ranked));
  }

  // Trafienia z nazwą zgodną z mailem przed resztą: miara wzięta za symbol („10x10”) daje kompresy przed workami.
  // Bez wariantu z maila zgodne porządkuje liczba wspólnych słów i liczb z linią („0,17 mm” przed „0,10 mm”).
  const agrees = (p: SubiektProduct) => nameAgrees(mailName, String(p.tw_Nazwa ?? ""));
  const words = lineTokens(line.text);
  // Wspólne słowa z linią; przy remisie wyżej towar z mniejszą liczbą słów spoza linii („Oranwash L 140 ml” przed „Oranwash VL CF 140ML”).
  // Krótkie kody linii („20/0,3”, „+BF”, „W20”) ważą więcej niż zwykłe słowa — rozstrzygają wariant („20/0,3 BF” przed „22/0,3 BF biała”).
  const score = (p: SubiektProduct) => {
    const t = [...lineTokens(`${p.tw_Nazwa ?? ""}`)];
    const hit = t.filter((w) => words.has(w)).length;
    return 3 * hintHits(p, line.hints) + hit - (t.length - hit) / 100;
  };
  const agreeing = fuzzy.filter(agrees);
  if (!label) agreeing.sort((a, b) => score(b) - score(a));
  const ordered = [...agreeing, ...fuzzy.filter((p) => !agrees(p))];
  const candidates = uniqueById([...leading, ...ordered, ...trailing]).slice(0, ZK_MATCH_MAX_CANDIDATES).map(toProductOption);
  if (candidates.length === 0) {
    return { ...base, level: "brak", chosen: null, candidates: [], reason: codeReason ?? "nie znaleziono w Subiekcie" };
  }
  return {
    ...base,
    level: "do_sprawdzenia",
    chosen: null,
    candidates,
    reason: codeReason ?? (symbolFound ? "symbol niejednoznaczny, podobne nazwy" : "znalezione po nazwie - sprawdź"),
  };
}

/** „każdy kolor po 3” — wszystkie aktywne warianty rodziny z kodu, każdy jako osobny wiersz do potwierdzenia. */
async function matchEachVariant(line: ParsedMailLine, deps: ZkMatchDeps): Promise<MatchedZkLine[] | null> {
  const each = line.eachVariantQuantity;
  if (each == null) return null;
  for (const code of line.codes ?? []) {
    const anchor = (await productsForCode(code, deps.searchProducts)).find((h) => nameAgrees(line.name || line.text, String(h.product.tw_Nazwa ?? "")))?.product;
    if (!anchor) continue;
    const family = [anchor, ...(await siblingsWith(anchor, () => true, deps.searchProducts))].slice(0, 12);
    return family.map((p, i) => ({
      text: `${line.text} → ${clean(p.tw_Nazwa)}`,
      ...(line.source ? { source: line.source } : {}),
      quantity: each,
      level: "do_sprawdzenia" as const,
      chosen: null,
      candidates: [toProductOption(p)],
      reason: `„każdy wariant po ${each}” - wariant ${i + 1} z ${family.length}, usuń zbędne`,
    }));
  }
  return null;
}

/** NIP w zapisach spotykanych na kartach: 1234567890, 123-456-78-90, 123-45-67-890. */
export function nipSearchForms(nip: string): string[] {
  const d = nip.replace(/\D/g, "");
  if (d.length !== 10) return [];
  return [d, `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8)}`, `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5, 7)}-${d.slice(7)}`];
}

/** Równoległość zapytań do Subiekta przy rozpoznawaniu linii (30 linii × kilka zapytań to za dużo naraz). */
const LINE_CONCURRENCY = 4;

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Klient z maila. „Pewne” tylko z adresu albo NIP-u z karty — przy kilku kartach, gdy dokumenty z ostatniego roku
 * ma tylko jedna. Domena, nazwa z domeny i nazwa z treści dają podpowiedzi (karta z najświeższym dokumentem pierwsza).
 * Test wsteczny 20.11: 9 z 23 maili bez żadnej podpowiedzi (zdjęcia z WhatsApp, domena inna niż na karcie).
 */
export async function matchZkClient(
  mail: Pick<ParsedMail, "senderEmail" | "nip"> & Partial<Pick<ParsedMail, "onlyOwnSender" | "nameHints">>,
  deps: ZkMatchDeps
): Promise<MatchedZkClient> {
  const email = mail.senderEmail?.toLowerCase() ?? null;
  const several = async (cards: SubiektKontrahent[], what: string): Promise<MatchedZkClient> => {
    const { ranked, onlyActive } = await rankCards(cards, deps);
    if (onlyActive) return { level: "pewne", chosen: onlyActive, candidates: [], reason: `${what} na kilku kartach — dokumenty z ostatniego roku ma tylko ta` };
    return { level: "do_sprawdzenia", chosen: null, candidates: ranked.slice(0, ZK_MATCH_MAX_CANDIDATES), reason: `${what} jest na kilku kartach — pierwsza ma najświeższy dokument` };
  };
  const hints = async (cards: SubiektKontrahent[], reason: string): Promise<MatchedZkClient | null> => {
    if (!cards.length) return null;
    const { ranked } = await rankCards(cards, deps);
    return { level: "do_sprawdzenia", chosen: null, candidates: ranked.slice(0, ZK_MATCH_MAX_CANDIDATES), reason };
  };

  if (email) {
    const exact = (await deps.searchClients({ search: email, pageSize: 10 })).filter((k) => cardHasEmail(k, email));
    if (exact.length === 1) return { level: "pewne", chosen: toClientOption(exact[0]!), candidates: [], reason: "adres maila z karty klienta" };
    if (exact.length > 1) return several(exact, "ten sam adres");
  }
  if (mail.nip) {
    // Wyszukiwarka porównuje podciąg zapisanego NIP-u, a karty mają go raz bez kresek, raz z kreskami.
    const found: SubiektKontrahent[] = [];
    for (const form of nipSearchForms(mail.nip)) found.push(...(await deps.searchClients({ search: form, pageSize: 10 })));
    const exact = found.filter((k) => clean(k.adr_NIP).replace(/\D/g, "") === mail.nip);
    const ids = new Set(exact.map((k) => k.kh_Id));
    if (ids.size === 1) return { level: "pewne", chosen: toClientOption(exact[0]!), candidates: [], reason: "NIP z maila" };
    if (ids.size > 1) return several(exact, "ten sam NIP");
  }
  const domain = email?.split("@")[1] ?? "";
  if (domain && !FREE_MAIL_DOMAINS.has(domain)) {
    const sameDomain = (await deps.searchClients({ search: `@${domain}`, pageSize: 20 })).filter((k) =>
      clean(k.kh_EMail).toLowerCase().split(/[\s,;]+/).some((e) => e.endsWith(`@${domain}`))
    );
    const byDomain = await hints(sameDomain, `adresu nie ma na żadnej karcie — podpowiedzi z tej samej domeny ${domain}`);
    if (byDomain) return byDomain;
    // Domena firmy, której nie ma na karcie („zebodentlab.pl” przy karcie „ZĘBODENT”): nazwa z domeny, coraz krótsza.
    const label = domain.split(".")[0]!.replace(/[^a-z0-9]/g, "");
    for (const stem of [...new Set([label, label.slice(0, 6), label.slice(0, 5)])].filter((x) => x.length >= 5)) {
      const byName = (await deps.searchClients({ search: stem, pageSize: 10 })).filter((k) => foldSearchText(`${k.adr_Nazwa ?? ""} ${k.adr_NazwaPelna ?? ""}`).toLowerCase().includes(stem));
      const found = byName.length <= 5 ? await hints(byName, `adresu i domeny ${domain} nie ma na kartach — podpowiedzi po podobnej nazwie`) : null;
      if (found) return found;
    }
  }
  // Bez adresu klienta (zdjęcie z WhatsApp przekazane przez biuro): nazwa z treści („order to Fjordent”).
  for (const raw of mail.nameHints ?? []) {
    const hint = COUNTRY_PL[raw.toLowerCase()] ?? raw;
    const word = foldSearchText(hint).toLowerCase();
    const byName = (await deps.searchClients({ search: hint, pageSize: 10 })).filter((k) => foldSearchText(`${k.adr_Nazwa ?? ""} ${k.adr_NazwaPelna ?? ""}`).toLowerCase().includes(word));
    const found = byName.length && byName.length <= 5 ? await hints(byName, `w mailu nie ma adresu klienta — podpowiedzi po nazwie „${hint}” z treści`) : null;
    if (found) return found;
  }
  const reason = email
    ? "adresu nie ma na żadnej karcie"
    : mail.onlyOwnSender
      ? "w mailu jest tylko adres Mikranu, bez nagłówka klienta"
      : "w mailu nie ma adresu nadawcy";
  return { level: "brak", chosen: null, candidates: [], reason };
}

export async function matchZkMail(mail: ParsedMail, deps: ZkMatchDeps): Promise<ZkMailMatch> {
  const senderKey = shadowSenderKey(mail.senderEmail);
  const [client, lines] = await Promise.all([
    matchZkClient(mail, deps).then(async (c) => (senderKey && deps.learnedClients ? applyLearnedClient(c, await deps.learnedClients(senderKey)) : c)),
    mapLimit(mail.lines, LINE_CONCURRENCY, async (l) => {
      const each = await matchEachVariant(l, deps);
      if (each) return each;
      // Każdy wariant (nr.6, R1, A3, 505…) to osobna pozycja ZK z własną ilością.
      if (l.variants?.length) {
        return Promise.all(l.variants.map((v) => matchZkLine({ ...l, quantity: v.quantity, variants: [] }, deps, { variantLabel: v.label })));
      }
      return [await matchZkLine(l, deps)];
    }),
  ]);
  // Odczyt zdjęcia przez AI bywa błędny (pomiar II: 2 złe ilości na jednym zdjęciu) — nigdy „pewne”.
  const all = lines.flat().map((l) => {
    if (!l.fromImage || l.level !== "pewne" || !l.chosen) return l;
    return { ...l, level: "do_sprawdzenia" as const, candidates: [l.chosen], chosen: null, reason: `ze zdjęcia - sprawdź ilość i towar (${l.reason})` };
  });
  // Nauka tekst → towar działa tylko przy znanym kliencie; „Pewne” z nauki tylko przy kliencie pewnym.
  const kh = client.chosen?.khId ?? client.candidates[0]?.khId;
  const learned = kh && deps.learnedAlias
    ? await mapLimit(all, LINE_CONCURRENCY, async (l) => {
        const key = l.key;
        return key ? applyLearnedLine(l, await deps.learnedAlias!(kh, key), client.level === "pewne") : l;
      })
    : all;
  return { client, lines: learned.slice(0, ZK_MATCH_MAX_POSITIONS) };
}
