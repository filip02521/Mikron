/**
 * Wklejony mail klienta → nadawca, NIP i linie z towarami (czysta logika, serwer i klient).
 * Dopasowanie do Subiekta robi `match.ts`; tutaj tylko czytamy tekst.
 */

import { parseOrderLine, parseVariantContinuation, type OrderLineVariant } from "./order-line";
import { MIKRAN_COMPANY } from "@/lib/company";
import { htmlTableRows, htmlToBlockText, joinWrappedTableRows, rowFitsColumns, tableColumnsFromHeader, tableRowToLine, textTableCells, type TableColumns } from "./order-table";

export type ParsedMailLine = {
  /** Linia z maila po zdjęciu punktora — pokazywana handlowcowi jako cytat. */
  text: string;
  /** null = w mailu nie ma ilości (pole zostaje puste, nie zgadujemy). */
  quantity: number | null;
  /** Tokeny wyglądające na symbol towaru (z cyfrą), w kolejności z maila. */
  symbols: string[];
  /** Rdzenie słów do wyszukiwania po nazwie (bez ilości, jednostek i słów grzecznościowych). */
  nameStems: string[];
  /** Krótkie kody z literą i cyfrą („4B”, „A33”) — tylko do kolejności podpowiedzi, nie do zapytania. */
  hints: string[];
  /** Nazwa bez ilości i kodów — kontrola zgodności z towarem wskazanym przez kod (order-line.ts). */
  name?: string;
  unit?: string | null;
  /** Kody klienta z linii: kod Mikran, symbol, REF, kod sklepu z opcją — co to jest, rozstrzyga Subiekt. */
  codes?: string[];
  /** Warianty tej linii (osobne pozycje ZK). */
  variants?: OrderLineVariant[];
  /** „każdy kolor po 3” — wszystkie warianty rodziny po tyle, do potwierdzenia. */
  eachVariantQuantity?: number | null;
  packNote?: string | null;
  /** Wiersz tabeli (HTML albo kolumny w tekście). */
  fromTable?: boolean;
  /** Skąd pozycja, gdy nie z treści maila: „PDF: PO123.pdf”, „Zdjęcie: IMG_1.jpg”. */
  source?: string;
  /** Pozycja odczytana ze zdjęcia przez AI — nigdy „pewne”. */
  fromImage?: boolean;
};

export type ParsedMail = {
  /** Nadawca spoza firmy: w przekazanym mailu nadawca najgłębszej wiadomości, inaczej pierwszy adres z Od:/From: albo z treści. */
  senderEmail: string | null;
  /** W mailu są tylko adresy Mikranu (np. przekazany bez nagłówka klienta). */
  onlyOwnSender: boolean;
  /** NIP z treści (10 cyfr), gdy jest. */
  nip: string | null;
  lines: ParsedMailLine[];
  /** Nazwy, które mogą wskazać klienta, gdy adresu brak („order to Fjordent”, „Laboratorium Wymyślone Sp. z o.o.”) — tylko podpowiedzi. */
  nameHints?: string[];
};

const NAME_STOPWORDS = new Set(
  "hello hi hey dear thanks thank please order orders send our this there have good happy weekend evening morning regards best kind greetings dzień dobry witam pozdrawiam dziękuję dziekuje proszę prosze zamówienie zamowienie zamówienia zamawiam faktura faktury dostawa paczka wysyłka mikran poniedziałek wtorek środa czwartek piątek sobota niedziela styczeń luty marzec kwiecień maj czerwiec lipiec sierpień wrzesień październik listopad grudzień monday tuesday wednesday thursday friday saturday sunday".split(
    " "
  )
);

/**
 * Nazwy firmy z treści klienta (nad podpisem): słowa przed formą prawną („Laboratorium Wymyślone Sp. z o.o.”) i słowa z wielkiej litery
 * („order to Fjordent”), bez grzeczności, dni i miesięcy. Tylko do podpowiedzi klienta, gdy nie ma adresu ani NIP-u.
 */
function nameHintsFrom(lines: string[], start: number): string[] {
  const out: string[] = [];
  let started = false;
  for (const raw of lines.slice(start, start + 40)) {
    const line = cleanLine(raw);
    if (!line) continue;
    // Nagłówki nad treścią („Od: … Temat: …”) pomijamy; nagłówek albo podpis po treści kończy wiadomość.
    if (HEADER_RE.test(line) || FROM_HEADER_RE.test(line)) {
      if (started) break;
      continue;
    }
    // Podpis („Pozdrawiam …”) kończy zawsze — imię z podpisu biura to nie klient.
    if (STOP_RE.test(line)) break;
    if (HAS_EMAIL_RE.test(line) || /https?:\/\//i.test(line)) continue;
    started = true;
    const legal = /([\p{L}][\p{L}&.\- ]{2,40}?)\s+(?:sp\.?\s*z\s*o\.?\s*o|s\.?\s*a\.|s\.?\s*c\.|sp\.?\s*j\.?)/iu.exec(line);
    if (legal) out.push(legal[1]!.trim());
    for (const w of line.split(/[^\p{L}'’-]+/u)) {
      if (w.length >= 4 && /^\p{Lu}/u.test(w) && !NAME_STOPWORDS.has(w.toLowerCase())) out.push(w.replace(/[’']s$/u, ""));
    }
  }
  return [...new Set(out)].slice(0, 4);
}

/** Domeny firmy — adres handlowca w przekazanym mailu to nie klient. */
const OWN_DOMAINS = ["mikran.pl", "mikran.com"];

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const HAS_EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
/** Nagłówek wiadomości — tylko z dwukropkiem („Do tego 2 szt.” to treść, nie nagłówek). */
const HEADER_RE = /^(od|from|do|to|dw|cc|temat|subject|data|date|wysłano|sent|adres|adres dostawy)\s*:/i;
/** Dane firmy w stopce — numer bez dwukropka („NIP 7831728392”) wyglądałby na symbol. */
const COMPANY_LINE_RE = /^(nip|regon|krs|bdo|ul\.|tel\b|tel\.|telefon|kom\.|kom\b|mob\.|fax)/i;
/** Koniec treści zamówienia: podpis, cytat poprzedniej wiadomości. */
const STOP_RE = /^(--\s*$|_{3,}\s*$|pozdrawiam|z powa[żz]aniem|dzi[ęe]kuj[ęe]|dziekuje|best regards|regards|w dniu .* napisa[łl]|on .* wrote|-{2,}\s*(original|oryginalna))|napisa[łl](\(a\))?:\s*$|wrote:\s*$/i;
/** Granica cytowanej poprzedniej wiadomości (odpowiedź) — dalej nie szukamy NIP-u klienta. */
const REPLY_BOUNDARY_RE = /^(-{2,}\s*(original message|oryginalna wiadomo[śs][ćc])|w dniu .* napisa[łl]|on .* wrote)|napisa[łl](\(a\))?:\s*$|wrote:\s*$/i;
/** Początek przekazanej wiadomości (Gmail, Outlook, Thunderbird). */
const FORWARD_RE = /^-{2,}\s*(forwarded message|wiadomo[śs][ćc] przekazana dalej)|^(pocz[ąa]tek przekazywanej wiadomo[śs]ci|begin forwarded message)\s*:?|^(fwd|pd|fw):/i;
const FROM_HEADER_RE = /^\s*\**(od|from)\**\s*:/i;

const UNIT = String.raw`(?:szt|sztuk|sztuki|sztuka|op|opak|opakowa[nń]|opakowania|opakowanie|kpl|kompl|komplet|komplety|pcs|pc|pak|paczk[aię]|kart|karton|kartony|x|×)\.?`;
const QTY_BEFORE_UNIT_RE = new RegExp(String.raw`(?:^|[\s(:–-])(\d{1,4}(?:[.,]\d{1,2})?)\s*${UNIT}(?=$|[\s,.;)])`, "i");
const QTY_AFTER_X_RE = /(?:^|\s)(?:x|×|ilo[śs][ćc]\s*:?|qty\s*:?)\s*(\d{1,4}(?:[.,]\d{1,2})?)(?=$|[\s,.;)])/i;
/** „gips – 4” (myślnik po spacji — nie „AB-1234”). */
const QTY_TRAILING_DASH_RE = /\s[–:=-]\s*(\d{1,4})\s*$/;

const STOPWORDS = new Set(
  [
    "proszę", "prosze", "poproszę", "poprosze", "prosimy", "zamawiam", "zamawiamy", "zamówienie", "zamowienie",
    "zamówić", "zamowic", "potrzebuję", "potrzebuje", "potrzebujemy", "chcę", "chce", "chcemy", "dzień", "dzien",
    "dobry", "witam", "tego", "samego", "samo", "same", "taki", "taka", "takie", "jak", "ostatnio", "poprzednio",
    "dla", "nas", "mnie", "chciałabym", "chciałbym", "chcielibyśmy", "chciałam", "zamawialiśmy", "zgodnie", "państwa", "ofertą", "niniejszym", "cenie", "cena", "netto", "brutto", "oraz", "również", "rowniez", "też", "tez", "jeszcze", "który", "ktory", "która", "ktora",
    "które", "ktore", "sztuk", "sztuki", "sztuka", "opakowanie", "opakowania", "opakowań", "opak", "komplet",
    "rozmiar", "rozm", "kolor", "zęby", "zębów", "ząb", "produkt", "produkty", "produktów", "towar", "towary", "towarów", "firmy", "poniższe", "poniższych", "następujące", "następujących", "pilne", "pilnie", "the", "and", "please", "order",
  ].map((w) => w.toLowerCase())
);

/** Pogrubienie z Gmaila w wersji tekstowej: „*969* - 10szt”, „*2opk*” → bez gwiazdek (inaczej kod nie jest kodem). */
const BOLD_RE = /(^|[\s(])\*([^*\s][^*]*?)\*(?=$|[\s),.;:])/g;

/**
 * Krótkie kody z nazwy do kolejności i do zapytania „kod + słowo”: litera z cyfrą („4B”, „W20”, „R1”)
 * i wymiar ściernicy („20/0,3”). Za krótkie na symbol, ale rozstrzygają wariant (test wsteczny 20.11: „Motyl Pro W20”).
 */
function shortCodeHints(tokens: string[]): string[] {
  const codes = tokens.filter((t) => /^(?=.*\p{L})(?=.*\d)[\p{L}\d]{2,3}$/u.test(t) || /^\d{1,3}\/\d(?:[.,]\d{1,2})?$/.test(t)).map((t) => t.toLowerCase());
  // Wariant z plusem („BF+”, „+BF”, „HD+”) to osobny towar w Subiekcie („20/0,2+BF” obok „20/0,2BF”) — zapisany jako „+bf”.
  const plus = tokens.flatMap((t) => {
    const m = /^\+([A-Za-z]{1,4})$|^([A-Za-z]{1,4})\+$/.exec(t);
    return m ? [`+${(m[1] ?? m[2])!.toLowerCase()}`] : [];
  });
  return [...new Set([...codes, ...plus])];
}

function cleanLine(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(BOLD_RE, "$1$2")
    .replace(/^\s*(?:[-*•·–]|\d{1,2}[.)])\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(raw: string): number | null {
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Ilość i fragment linii, który ją zawierał (żeby nie wziąć liczby ilości za symbol). */
export function extractQuantity(line: string): { quantity: number | null; span: string | null } {
  for (const re of [QTY_AFTER_X_RE, QTY_BEFORE_UNIT_RE, QTY_TRAILING_DASH_RE]) {
    const m = line.match(re);
    if (m?.[1]) return { quantity: toNumber(m[1]), span: m[0] };
  }
  return { quantity: null, span: null };
}

/** Symbol: ma cyfrę i ≥5 znaków, albo litery z cyframi od 4 znaków („WD-K012”, „517019”), nie rozmiar „012”. */
export function looksLikeSymbol(token: string): boolean {
  if (!/\d/.test(token)) return false;
  if (!/^[\p{L}\d][\p{L}\d./-]*[\p{L}\d]$/u.test(token)) return false;
  if (/^\d+[.,]\d+$/.test(token)) return false;
  // Kod pocztowy, numer dokumentu („2859/M/05/2025”), data.
  if (/^\d{2}-\d{3}$/.test(token) || /^\d+\/.*\/(19|20)\d{2}$/.test(token) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(token)) return false;
  const hasLetter = /\p{L}/u.test(token);
  return token.length >= 5 || (hasLetter && token.length >= 4);
}

/** Rdzeń słowa do wyszukiwania podciągiem (odmiana: „kompozytu” → „kompoz”). */
export function wordStem(word: string): string {
  const w = word.toLowerCase();
  if (w.length <= 5) return w;
  return w.slice(0, Math.max(5, Math.min(6, w.length - 2)));
}

export function isOwnEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return OWN_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

function findSenderEmail(lines: string[]): string | null {
  const headerFirst = [...lines.filter((l) => /^\s*(od|from)\s*:/i.test(l)), ...lines];
  for (const l of headerFirst) {
    for (const m of l.match(EMAIL_RE) ?? []) {
      const email = m.toLowerCase().replace(/\.$/, "");
      if (!isOwnEmail(email)) return email;
    }
  }
  return null;
}

/** Litery cyrylicy wyglądające jak łacińskie (pomiar: „NIР” z cyrylicznym Р w stopce). */
const LOOKALIKE: Record<string, string> = { "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "Х": "X", "І": "I", "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "і": "i" };
export function latinLookalikes(text: string): string {
  return text.replace(/[АВЕКМНОРСТХІаеорсхі]/g, (ch) => LOOKALIKE[ch] ?? ch);
}

/**
 * Pierwszy NIP z tekstu, który nie jest NIP-em Mikranu — stopka naszej odpowiedzi w przekazanym wątku
 * dawała klienta „Mikran” (test wsteczny 20.11).
 */
function findNip(raw: string): string | null {
  const text = latinLookalikes(raw);
  for (const m of text.matchAll(/NIP\s*:?\s*(?:PL)?\s*((?:\d[\s-]?){10})/gi)) {
    const digits = m[1]!.replace(/\D/g, "");
    if (digits.length === 10 && digits !== MIKRAN_COMPANY.nip) return digits;
  }
  return null;
}

function isPhoneLike(line: string): boolean {
  return /(?:\+?\d[\s-]?){9,}/.test(line) && !/\p{L}{4,}/u.test(line.replace(/tel\.?|mob\.?|kom\.?/gi, ""));
}

/** Słowa linii; przecinek dziesiętny zostaje w słowie („20/0,3”, „0,7mm”) — inaczej wymiar ściernicy rozpada się na „20/0” i „3”. */
function tokensOf(text: string): string[] {
  return text
    .split(/[\s;()]+|,(?!\d)|(?<!\d),/)
    .map((t) => t.replace(/^[.:*]+|[.:*]+$/g, ""))
    .filter(Boolean);
}

/** Słowa z nazwy (bez słów grzecznościowych) jako rdzenie do wyszukiwania. */
function wordStems(tokens: string[]): string[] {
  return tokens.filter((t) => /^\p{L}{3,}$/u.test(t) && !STOPWORDS.has(t.toLowerCase())).map(wordStem);
}

/** Wstęp listy („Chciałabym zamówić zęby z Majora Super Lux:”) — dopowiada nazwę liniom pod nim. */
export function introContextStems(line: string): string[] {
  return /:\s*$/.test(line) ? wordStems(tokensOf(line)) : [];
}

export function parseMailLine(text: string, contextStems: string[] = []): ParsedMailLine | null {
  const { quantity, span } = extractQuantity(text);
  const rest = span ? text.replace(span, " ") : text;
  const tokens = tokensOf(rest);
  const symbols = [...new Set(tokens.filter(looksLikeSymbol))].slice(0, 3);
  // Krótki kod z literą i cyframi („A33”) — rozmiar w nazwie towaru; za krótki na symbol.
  const codes = tokens.filter((t) => /^(?=.*\p{L})(?=.*\d)[\p{L}\d]{3}$/u.test(t)).map((t) => t.toLowerCase());
  const ownStems = wordStems(tokens.filter((t) => !symbols.includes(t)));
  const nameStems = [...new Set([...codes, ...contextStems, ...ownStems])].slice(0, 4);
  const hints = shortCodeHints(tokens);
  if (quantity == null && symbols.length === 0) return null;
  if (symbols.length === 0 && codes.length === 0 && ownStems.length === 0) return null;
  return { text, quantity, symbols, nameStems, hints };
}

function emailsIn(line: string): string[] {
  return (line.match(EMAIL_RE) ?? []).map((m) => m.toLowerCase().replace(/\.$/, ""));
}

/**
 * Przekazany mail: klient to nadawca ostatniej (najgłębszej) przekazanej wiadomości, a zamówienie leży pod jej
 * nagłówkiem — nie notatka kolegi nad nim ani odpowiedź dostawcy w środku łańcucha.
 */
function forwardedStart(lines: string[]): { sender: string | null; start: number } | null {
  const markers = lines.flatMap((l, i) => (FORWARD_RE.test(l.trim()) ? [i] : []));
  // Od najgłębszego: przekazana dalej nasza własna wiadomość (np. oferta handlowca) nie jest zamówieniem klienta.
  for (const marker of markers.reverse()) {
    const fromIdx = lines.findIndex((l, i) => i > marker && FROM_HEADER_RE.test(l));
    if (fromIdx < 0) continue;
    const sender = emailsIn(lines[fromIdx]!).find((e) => !isOwnEmail(e));
    if (sender) return { sender, start: fromIdx + 1 };
  }
  return null;
}

/**
 * Najnowsza wiadomość od klienta w wątku odpowiedzi (biuro przekazuje swoją odpowiedź „jasne, dziś wyjedzie”,
 * a zamówienie klienta jest kilka cytatów niżej — test wsteczny 20.11). Granice wiadomości: „… napisał(a):”,
 * „… wrote:”, „Od:/From:”; autor = adres z granicy (bywa w linii nad „napisał(a):”). Zwraca początek treści
 * pierwszej (najnowszej) wiadomości klienta z pozycją zamówienia; null = brak takich granic.
 */
function newestClientMessage(lines: string[]): { sender: string; start: number } | null {
  const isBoundary = (l: string) => /napisa[łl](\(a\))?:\s*$|wrote:\s*$/i.test(l.trim()) || FROM_HEADER_RE.test(l);
  const boundaries = lines.flatMap((l, i) => (isBoundary(l) ? [i] : []));
  if (!boundaries.length) return null;
  const hasOrderLine = (from: number, to: number) =>
    lines.slice(from, to).some((l) => {
      const line = cleanLine(l);
      if (!line || HEADER_RE.test(line) || STOP_RE.test(line)) return false;
      // Pozycja = ilość przy nazwie albo kodzie; sam numer („proszę wykreślić te 805”) to zmiana, nie zamówienie.
      const ol = parseOrderLine(line);
      return ol.quantity != null && (/\p{L}{3,}/u.test(ol.name) || ol.codes.length > 0);
    });
  for (let k = 0; k < boundaries.length; k++) {
    const at = boundaries[k]!;
    const author = [at, at - 1, at - 2].filter((i) => i >= 0).flatMap((i) => emailsIn(lines[i]!))[0];
    if (!author || isOwnEmail(author)) continue;
    // Nagłówek „Od:” — treść po pustej linii za blokiem nagłówków; „napisał(a):” — od następnej linii.
    let start = at + 1;
    if (FROM_HEADER_RE.test(lines[at]!)) while (start < lines.length && lines[start]!.trim() && HEADER_RE.test(lines[start]!.trim())) start++;
    const end = boundaries[k + 1] ?? lines.length;
    if (hasOrderLine(start, end)) return { sender: author, start };
  }
  return null;
}

export function toMailLine(row: ReturnType<typeof parseOrderLine>, extra: Partial<Pick<ParsedMailLine, "fromTable" | "source" | "fromImage">> = {}): ParsedMailLine {
  const tokens = tokensOf(row.name);
  return {
    text: row.text,
    quantity: row.quantity,
    symbols: [...new Set(tokens.filter(looksLikeSymbol))].slice(0, 3),
    nameStems: wordStems(tokens.filter((t) => !looksLikeSymbol(t))).slice(0, 4),
    hints: shortCodeHints(tokens),
    name: row.name,
    unit: row.unit,
    codes: row.codes,
    variants: row.variants,
    eachVariantQuantity: row.eachVariantQuantity,
    packNote: row.packNote,
    ...extra,
  };
}

/** Wiadomość klienta: od jej początku do cytatu poprzedniej wiadomości (tam bywa nasza stopka z naszym NIP-em). */
function clientMessageText(lines: string[], start: number): string {
  const end = lines.findIndex((l, i) => i >= start && (REPLY_BOUNDARY_RE.test(l.trim()) || (i > start && FORWARD_RE.test(l.trim()))));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/** Czyta wklejony mail. Linia z towarem = ma ilość albo symbol; nagłówki, podpis i cytat poprzedniej wiadomości pomijamy. */
/**
 * `document`: tekst z załącznika (PDF) — gdy ma tabelę z nagłówkiem, pozycjami są tylko jej wiersze
 * (numer zamówienia, adres i NIP nad tabelą nie są towarami).
 */
export function parseCustomerMail(raw: string, opts: { html?: string | null; document?: boolean } = {}): ParsedMail {
  // Cytat „> ” zdejmujemy, nie pomijamy: w przekazanym mailu zamówienie klienta bywa całe w cytacie.
  // Mail z HTML bez tabeli zamówienia: treść z HTML blok po bloku (wersja tekstowa łamie i zlewa pozycje);
  // nagłówki dodane przez OnTime nad treścią („Od: … Temat: …”) zostają z wersji tekstowej.
  const htmlRows = opts.html ? htmlTableRows(opts.html) : [];
  const text = (() => {
    const plain = String(raw ?? "").replace(/\r\n?/g, "\n");
    if (!opts.html || htmlRows.length) return plain;
    const blocks = htmlToBlockText(opts.html);
    if (!blocks) return plain;
    const head: string[] = [];
    for (const l of plain.split("\n")) {
      if (!HEADER_RE.test(l.trim())) break;
      head.push(l);
    }
    return [...head, "", blocks].join("\n");
  })();
  const splitLines = text.split("\n").map((l) => l.replace(/^(\s*>)+\s?/, ""));
  const rawLines = opts.document ? joinWrappedTableRows(splitLines) : splitLines;
  // Przekazana wiadomość klienta; gdy przekazana jest nasza odpowiedź — najnowsza wiadomość klienta w cytatach.
  const ownTop = (() => {
    const fromLine = rawLines.find((l) => FROM_HEADER_RE.test(l));
    return Boolean(fromLine && emailsIn(fromLine).length && emailsIn(fromLine).every(isOwnEmail));
  })();
  const forwarded = forwardedStart(rawLines) ?? (ownTop ? newestClientMessage(rawLines) : null);
  const senderEmail = forwarded?.sender ?? findSenderEmail(rawLines);
  const nip = findNip(clientMessageText(rawLines, forwarded?.start ?? 0));
  const lines: ParsedMailLine[] = [];

  // Tabela z HTML (najnowsza wiadomość): jedna linia na wiersz; jej komórki pomijamy potem w tekście.
  const tableCells = new Set<string>();
  let htmlColumns: TableColumns | null = null;
  for (const cells of htmlRows) {
    htmlColumns = tableColumnsFromHeader(cells) ?? htmlColumns;
    const row = tableRowToLine(cells, htmlColumns);
    if (!row) continue;
    for (const c of cells) tableCells.add(c.replace(/\s+/g, " ").trim().toLowerCase());
    lines.push(toMailLine(row, { fromTable: true }));
  }

  let bodyStarted = lines.length > 0;
  let context: string[] = [];
  let textColumns: TableColumns | null = null;
  /** Wiersze dopasowane do nagłówka tabeli — w dokumencie (PDF) tylko one są pozycjami. */
  const headerRows = new Set<ParsedMailLine>();
  for (const rawLine of rawLines.slice(forwarded?.start ?? 0)) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    // Nagłówek kolejnej (starszej) wiadomości w treści — dalej jest cytat, np. zamówienie z poprzedniego miesiąca.
    if (bodyStarted && FROM_HEADER_RE.test(line)) break;
    if (HEADER_RE.test(line) || COMPANY_LINE_RE.test(line)) continue;
    if (STOP_RE.test(line)) {
      if (bodyStarted) break;
      continue;
    }
    if (HAS_EMAIL_RE.test(line) || /https?:\/\//i.test(line) || isPhoneLike(line)) continue;
    // Sam numer zamówienia klienta („ZAM/2026/10/01771”, „PO105406”) to nie pozycja.
    if (/^(?:nr\.?\s*)?(?:(?:ZAM|PO)[\s/-]?\d[\w/-]*|\d{1,5}\/\d{4}\/\d{1,2}(?:\/\d{1,2})?)$/i.test(line)) continue;
    if (tableCells.has(line.toLowerCase())) continue;

    // Wiersz tabeli w tekście (tabulatory albo szerokie odstępy) — przed zwinięciem spacji.
    const cells = textTableCells(rawLine);
    if (cells && tableColumnsFromHeader(cells)) {
      textColumns = tableColumnsFromHeader(cells);
      continue;
    }
    const row = cells ? tableRowToLine(cells, textColumns) : null;
    if (row) {
      const ml = toMailLine(row, { fromTable: true });
      if (textColumns && rowFitsColumns(cells!, textColumns)) headerRows.add(ml);
      lines.push(ml);
      bodyStarted = true;
      continue;
    }

    // „Kształt: 7 x1”, „505 - 2szt, 506 - 3szt” pod pozycją bez ilości — warianty tej pozycji.
    const last = lines.at(-1);
    const more = last && last.quantity == null ? parseVariantContinuation(line) : null;
    if (last && more) {
      last.variants = [...(last.variants ?? []), ...more];
      continue;
    }

    const ol = parseOrderLine(line);
    const familyIntro = /^\d{3,6}\s*:$/.test(line);
    const parsed = parseMailLine(line, context);
    if (parsed || familyIntro || ol.codes.length || ol.variants.length || ol.eachVariantQuantity != null) {
      const base = parsed ?? { text: ol.text, quantity: null, symbols: [], nameStems: wordStems(tokensOf(ol.name)), hints: shortCodeHints(tokensOf(ol.name)) };
      lines.push({
        ...base,
        quantity: ol.variants.length ? null : (ol.quantity ?? base.quantity),
        name: ol.name,
        unit: ol.unit,
        codes: ol.codes,
        variants: ol.variants,
        eachVariantQuantity: ol.eachVariantQuantity,
        packNote: ol.packNote,
      });
      bodyStarted = true;
    } else if (/:\s*$/.test(line)) {
      context = introContextStems(line);
    }
  }
  const onlyOwnSender = !senderEmail && rawLines.some((l) => emailsIn(l).some(isOwnEmail));
  const tableRows = lines.filter((l) => headerRows.has(l));
  const nameHints = nameHintsFrom(rawLines, forwarded?.start ?? 0);
  return { senderEmail, onlyOwnSender, nip, lines: opts.document && tableRows.length ? tableRows : lines, nameHints };
}
