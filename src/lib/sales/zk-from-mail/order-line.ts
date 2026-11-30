/**
 * Jedna linia zamówienia z maila → nazwa, ilość, kody i warianty (czysta logika).
 * Reguły z pomiaru na prawdziwych zamówieniach (docs/plans/zk-z-maila-gmail.md, sekcje 10–11):
 * - ilość ma znacznik („x3”, „-- 1 zestaw”, „4 szt”, „(1szt)”); liczba bez znacznika to kod albo wymiar;
 * - „po 20szt”, „(5 szt w op.)”, „zestaw 3 opakowań”, „200SZT. OP.” to rozmiar opakowania, nie ilość;
 * - kod klienta: „kod 747”, „1877 - …”, liczba na końcu linii; wymiary (98x16, 0,7mm, 25ml, 1000g) nie są kodami;
 * - warianty: lista „etykieta + ilość” (nr.6 - 6szt, R1 5szt, A1(1szt)) albo etykiety z jedną ilością („po 1 sztuce”).
 * Co z tego jest kodem Mikran, symbolem czy numerem REF, rozstrzyga dopiero Subiekt (match.ts).
 */

export type OrderLineVariant = { label: string; quantity: number | null };

export type ParsedOrderLine = {
  /** Linia po zdjęciu punktora i dopisków sklepu — pokazywana jako cytat. */
  text: string;
  /** Nazwa towaru bez ilości, kodów i wariantów — do szukania po nazwie i kontroli zgodności z kodem. */
  name: string;
  /** null = w linii nie ma ilości (pole zostaje puste albo 1 z oznaczeniem — decyduje ekran). */
  quantity: number | null;
  unit: string | null;
  /** Kandydaci na kod klienta (kod Mikran, symbol, REF, kod sklepu z opcją „16011-3”), w kolejności pewności. */
  codes: string[];
  /** Warianty z tej linii; puste = jedna pozycja. */
  variants: OrderLineVariant[];
  /** „każdy kolor po 3 szt.”, „po 10 z każdego koloru” — wszystkie warianty rodziny po tyle, do potwierdzenia. */
  eachVariantQuantity: number | null;
  /** Rozmiar opakowania z linii („po 20szt”, „48szt”) — informacja, nie ilość. */
  packNote: string | null;
};

const UNIT_WORDS = String.raw`szt|sztuk[aiy]?|sztukach|sztuce|op|opak|opakowa(?:nie|nia|ń|n)|zestaw(?:y|ów)?|kpl|komplet(?:y|ów)?|pcs|pc|ps|box(?:es)?|kart(?:on)?`;
const UNIT_RE = new RegExp(String.raw`^(?:${UNIT_WORDS})\.?$`, "i");
/** Liczba z jednostką miary — wymiar, nie ilość ani kod. */
const MEASURE_AFTER_RE = /^\s*(?:mm|cm|m|ml|l|g|gr|kg|µm?|mikr\w*|%|°c|cal|k)\b/i;
const NUM = String.raw`\d{1,4}(?:[.,]\d{1,2})?`;

function toNumber(raw: string): number | null {
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeUnit(raw: string | undefined | null): string | null {
  const u = String(raw ?? "").toLowerCase().replace(/\.$/, "");
  if (!u) return null;
  if (u.startsWith("szt") || u === "pcs" || u === "pc" || u === "ps") return "szt";
  if (u.startsWith("op")) return "op";
  if (u.startsWith("zestaw") || u.startsWith("kpl") || u.startsWith("komplet")) return "zestaw";
  if (u.startsWith("box")) return "op";
  if (u.startsWith("kart")) return "karton";
  return u;
}

/** Punktory, numeracja „1/-”, „1.”, dopisek sklepu „| mikran.pl”, gwiazdki z wyróżnień. */
export function cleanOrderLine(raw: string): string {
  return String(raw ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/^\s*(?:\d{1,2}\s*\/\s*-?|\d{1,2}[.)]|[-*•·–])\s+/, "")
    .replace(/^\s*\d{1,2}\s*\/-/, "")
    .replace(/\|\s*mikran\.pl/gi, " ")
    .replace(/\*\*/g, " ")
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=$|[\s),.;:])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Kawałek „etykieta + ilość”: „nr.6 - 6szt”, „R1 5szt”, „A1(1szt)”, „nr.23 x 6szt”, „15 x2”, „505 - 2szt”. */
const VARIANT_PIECE_RE = new RegExp(
  String.raw`^(?:(?:kształt|kolor|rozmiar|odcie[ńn]|nr)\s*[.:]?\s*)?([\p{L}\d][\p{L}\d.,/+]*?)\s*(?:[-–:]\s*|x\s*|\(\s*)?(${NUM})\s*(${UNIT_WORDS})?\.?\s*\)?$`,
  "iu"
);

function parseVariantPiece(piece: string): OrderLineVariant | null {
  const m = piece.trim().match(VARIANT_PIECE_RE);
  if (!m?.[1] || !m[2]) return null;
  const label = m[1].replace(/[.,]$/, "");
  // „2kg” w „(1x 2kg)” to wybór gramatury, nie wariant z ilością.
  if (MEASURE_AFTER_RE.test(piece.slice(piece.indexOf(m[2]) + m[2].length)) && !m[3]) return null;
  return { label, quantity: toNumber(m[2]) };
}

/** Lista wariantów z ilościami albo etykiety z jedną wspólną ilością („B1, A1,A2 po 1 sztuce”). */
export function parseVariantList(segment: string): { variants: OrderLineVariant[]; each: number | null } | null {
  const s = segment.trim();
  const eachM = s.match(new RegExp(String.raw`^(.*?)\s+po\s+(${NUM})\s*(?:${UNIT_WORDS})?\.?\s*$`, "iu"));
  if (eachM?.[1] && eachM[2]) {
    const labels = eachM[1].split(/\s*[,;]\s*/).map((x) => x.replace(/^.*?:\s*/, "").trim()).filter(Boolean);
    if (labels.length >= 2 && labels.every((l) => /^[\p{L}\d][\p{L}\d.,/+-]{0,7}$/u.test(l))) {
      return { variants: labels.map((label) => ({ label, quantity: toNumber(eachM[2]!) })), each: null };
    }
  }
  const pieces = s.split(/\s*[,;]\s*(?=[\p{L}\d])/u).filter(Boolean);
  if (pieces.length < 2) {
    const one = parseVariantPiece(s);
    return one && /^(?:nr|kształt|kolor|rozmiar|odcie)/i.test(s) ? { variants: [one], each: null } : null;
  }
  const parsed = pieces.map(parseVariantPiece);
  if (parsed.every((p): p is OrderLineVariant => p != null)) return { variants: parsed, each: null };
  return null;
}

/** Ilość „każdego wariantu”: „każdy kolor po 3szt”, „po 10 szt z każdego koloru”. */
function eachVariantQuantity(text: string): number | null {
  const m =
    text.match(new RegExp(String.raw`ka[żz]d(?:y|ego|ej)\s+\p{L}+\s+po\s+(${NUM})`, "iu")) ??
    text.match(new RegExp(String.raw`po\s+(${NUM})\s*(?:${UNIT_WORDS})?\.?\s+z\s+ka[żz]dego`, "iu"));
  return m?.[1] ? toNumber(m[1]) : null;
}

type QtyHit = { quantity: number; unit: string | null; start: number; end: number; strength: number };

/** Kandydaci na ilość ze znacznikiem; silniejszy znacznik wygrywa (x3 > „-- 1” > „4 szt”). */
function quantityHits(text: string): QtyHit[] {
  const hits: QtyHit[] = [];
  const push = (m: RegExpExecArray, numGroup: number, unitGroup: number | null, strength: number) => {
    const q = toNumber(m[numGroup]!);
    if (q == null) return;
    // Początek od samej liczby (wzorzec łapie też znak przed nią: „(”, spację) — ważne dla „w nawiasie”.
    const numAt = m.index + m[0].indexOf(m[numGroup]!);
    hits.push({ quantity: q, unit: unitGroup != null ? normalizeUnit(m[unitGroup]) : null, start: numAt, end: m.index + m[0].length, strength });
  };
  const add = (re: RegExp, numGroup: number, unitGroup: number | null, strength: number) => {
    for (const m of text.matchAll(re)) push(m as RegExpExecArray, numGroup, unitGroup, strength);
  };
  // „x3”, „× 2”, „x 4 opakowania” (x po spacji — nie „98x16”).
  add(new RegExp(String.raw`(?:^|\s)[x×]\s*(${NUM})(?:\s*(${UNIT_WORDS})\.?)?(?=$|[\s,;)])`, "giu"), 1, 2, 5);
  // „1x opakowanie”, „2x zestaw”.
  add(new RegExp(String.raw`(?:^|\s)(${NUM})\s*x\s+(${UNIT_WORDS})\b`, "giu"), 1, 2, 5);
  // „(1x 2kg)” — ilość w nawiasie przed wyborem wariantu.
  add(new RegExp(String.raw`\(\s*(${NUM})\s*x\s+`, "giu"), 1, null, 5);
  // „ilość: 3”, „qty 2”.
  add(new RegExp(String.raw`(?:ilo[śs][ćc]|qty)\s*:?\s*(${NUM})`, "giu"), 1, null, 5);
  // Koniec linii po myślniku: „-- 1 zestaw”, „-1szt”, „– 4”.
  add(new RegExp(String.raw`(?:--|(?:^|\s)[-–—=:])\s*(${NUM})\s*(${UNIT_WORDS})?\.?\s*$`, "giu"), 1, 2, 4);
  // „4 szt”, „2opk”, „10 boxes” — poza nawiasem i bez „po”/„op.” przed (to rozmiar opakowania).
  add(new RegExp(String.raw`(?:^|[\s(:–-])(${NUM})\s*(${UNIT_WORDS}|opk)\.?(?=$|[\s,.;)])`, "giu"), 1, 2, 3);
  return hits.filter((h) => {
    const before = text.slice(0, h.start);
    const inParens = before.lastIndexOf("(") > before.lastIndexOf(")");
    const packCtx = /(?:\bpo|\bw|\bop\.?|opakowani\w*|zestaw\w*|\/)\s*$/i.test(before.trimEnd() + " ".repeat(0)) && h.strength < 5;
    const packAfter = /^\s*(?:w\s+op|op\b|opak)/i.test(text.slice(h.end)) && h.strength < 5;
    return !(inParens && h.strength < 5) && !packCtx && !packAfter;
  });
}

/** Rozmiar opakowania widoczny w linii („po 20szt”, „(5 szt w op.)”, „48szt”) — tylko do podpowiedzi. */
function packNoteOf(text: string): string | null {
  const m =
    text.match(new RegExp(String.raw`\(\s*(?:po\s+)?${NUM}\s*szt[^)]*\)`, "iu")) ??
    text.match(new RegExp(String.raw`(?:po|w op\.?|opakowani\w*)\s+${NUM}\s*szt\w*`, "iu"));
  return m ? m[0].replace(/[()]/g, "").trim() : null;
}

const SHADE_RE = /^(?:[ABCD][1-4](?:[.,]5)?|BL[1-4]|OM[1-3]|0M[1-3])$/i;

/** Liczba, która nie jest kodem: część wymiaru (98x16), miara (25ml, 0,7mm), rok w dacie. */
function isMeasureContext(text: string, start: number, end: number): boolean {
  const before = text.slice(Math.max(0, start - 2), start);
  const after = text.slice(end);
  return /[x×]$/i.test(before) || /^[x×]\d/i.test(after) || MEASURE_AFTER_RE.test(after) || /^[.,]\d/.test(after);
}

/** Kody klienta z linii (bez tych, które są ilością albo wymiarem). */
function codesOf(text: string, used: Array<[number, number]>): { codes: string[]; leading: string | null } {
  const out: string[] = [];
  const free = (s: number, e: number) => !used.some(([a, b]) => s < b && e > a);
  const explicit = text.match(/\b(?:kod|nr\s*kat\.?|numer\s+katalogowy|ref)\s*[.:]?\s*([\p{L}\d][\p{L}\d./-]{1,15})/iu);
  if (explicit?.[1]) out.push(explicit[1].replace(/[.,]$/, ""));
  const lead = text.match(/^(\d{3,6}(?:-\d{1,2})?)\s*(?:[-–:]|$)/);
  if (lead?.[1] && !out.includes(lead[1])) out.push(lead[1]);
  for (const m of text.matchAll(/(?:^|[\s(])(\d{3,6}(?:-\d{1,2})?)(?=$|[\s,;)])/g)) {
    const code = m[1]!;
    const start = m.index! + m[0].indexOf(code);
    const end = start + code.length;
    if (!free(start, end) || isMeasureContext(text, start, end) || out.includes(code)) continue;
    // „frez nr 205”, „Shade 10” — numer wariantu, nie kod.
    if (/(?:\bnr\.?|\bshade|\bkolor|\bkształt)\s*$/i.test(text.slice(0, start))) continue;
    if (/^(19|20)\d{2}$/.test(code) && /\b(19|20)\d{2}\b/.test(text) && /\d{1,2}[./]\d{1,2}[./](19|20)\d{2}/.test(text)) continue;
    out.push(code);
  }
  return { codes: out, leading: lead?.[1] ?? null };
}

/** Nazwa bez ilości, kodów, nawiasów z wariantami i słów sklepu. */
function nameOf(text: string, codes: string[], cut: Array<[number, number]>): string {
  let s = text;
  for (const [a, b] of [...cut].sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + " " + s.slice(b);
  for (const c of codes) s = s.replace(new RegExp(String.raw`(?:kod\s*:?\s*)?\b${c.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")}\b`, "i"), " ");
  return s
    .replace(/\((?:[^()]*\d[^()]*)\)/g, " ")
    .replace(/\b(?:promocja|nowo[śs][ćc]|gratis)\b/gi, " ")
    // Zostaje samo „x” po wycięciu ilości („x 4”).
    .replace(/(?:^|\s)[x×](?=\s|$)/gi, " ")
    .replace(/(?:--|[-–—:])\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseOrderLine(raw: string): ParsedOrderLine {
  const text = cleanOrderLine(raw);
  const each = eachVariantQuantity(text);

  // Lista wariantów w nawiasie albo po „kod -”/dwukropku: „(nr.6 - 6szt, nr.12 - 6szt)”, „493 - R1 5szt, R2 5szt”.
  let variants: OrderLineVariant[] = [];
  const cut: Array<[number, number]> = [];
  for (const m of text.matchAll(/\(([^()]+)\)/g)) {
    const list = parseVariantList(m[1]!);
    if (list && list.variants.length && !(list.variants.length === 1 && list.variants[0]!.label.toLowerCase() === "po")) {
      variants = list.variants;
      cut.push([m.index!, m.index! + m[0].length]);
      break;
    }
  }
  if (!variants.length) {
    const afterLead = text.match(/^(\d{3,6})\s*[-–:]\s*(.+)$/);
    const tail = afterLead?.[2] ?? text.match(/(?:w\s+kolorze|kolor[y]?|odcie[ńn]\w*|kształt\w*|rozmiar\w*)\s*:\s*(.+)$/i)?.[1] ?? null;
    if (tail) {
      const list = parseVariantList(tail);
      if (list && list.variants.length >= 2) {
        variants = list.variants;
        const at = text.lastIndexOf(tail);
        cut.push([at, at + tail.length]);
      }
    }
    // Same pary „etykieta(Nszt)” w środku linii: „A1(1szt),A2(1szt),A3(1szt)”.
    if (!variants.length) {
      const pairs = [...text.matchAll(/([\p{L}\d][\p{L}\d.,]{0,6})\s*\(\s*(\d{1,4})\s*szt\w*\s*\)/giu)];
      if (pairs.length >= 2) {
        variants = pairs.map((p) => ({ label: p[1]!, quantity: toNumber(p[2]!) }));
        cut.push([pairs[0]!.index!, pairs.at(-1)!.index! + pairs.at(-1)![0].length]);
      }
    }
  }

  // „… 129 17105”, „… 250ml 904 340”: przedostatnia liczba to wariant, ostatnia to kod rodziny.
  if (!variants.length) {
    const pair = text.match(/\s(\d{2,4})\s+(\d{3,6}(?:-\d{1,2})?)\s*$/);
    if (pair?.[1] && pair[2] && !isMeasureContext(text, text.length - pair[0].length + 1, text.length - pair[0].length + 1 + pair[1].length)) {
      variants = [{ label: pair[1], quantity: null }];
      const at = text.length - pair[0].length;
      cut.push([at, at + 1 + pair[1].length]);
    }
  }

  const masked = cut.reduce((acc, [a, b]) => acc.slice(0, a) + " ".repeat(b - a) + acc.slice(b), text);
  const hits = quantityHits(masked).sort((a, b) => b.strength - a.strength || b.start - a.start);
  const qty = variants.length ? null : (hits[0] ?? null);
  const used: Array<[number, number]> = [...cut, ...(qty ? [[qty.start, qty.end] as [number, number]] : [])];
  const { codes } = codesOf(masked, used);
  const shades = codes.filter((c) => SHADE_RE.test(c));
  const finalCodes = codes.filter((c) => !shades.includes(c));
  return {
    text,
    name: nameOf(text, finalCodes, used),
    quantity: qty?.quantity ?? null,
    unit: qty?.unit ?? null,
    codes: finalCodes,
    variants,
    eachVariantQuantity: each,
    packNote: packNoteOf(text),
  };
}

/**
 * Linia doklejająca wariant do poprzedniej pozycji: „Kształt: 7 x1”, „15 x2”, „Kolor: B1 x1”, „505 - 2szt, 506 - 3szt”.
 * null = to nie jest linia wariantu.
 */
export function parseVariantContinuation(raw: string): OrderLineVariant[] | null {
  const text = cleanOrderLine(raw);
  if (!text || text.length > 120) return null;
  if (/[\p{L}]{4,}/u.test(text.replace(/\b(?:kształt|kolor|rozmiar|odcie[ńn]|szt\w*|sztuk\w*|opak\w*)\b/giu, ""))) return null;
  const list = parseVariantList(text.replace(/^(?:kształt|kolor|rozmiar|odcie[ńn])\s*:\s*/i, ""));
  if (list?.variants.length) return list.variants;
  const one = text.replace(/^(?:kształt|kolor|rozmiar|odcie[ńn])\s*:\s*/i, "").match(new RegExp(String.raw`^([\p{L}\d][\p{L}\d.,/]{0,7})\s*[x×]\s*(${NUM})$`, "iu"));
  return one?.[1] && one[2] ? [{ label: one[1], quantity: toNumber(one[2]) }] : null;
}

export function isUnitWord(word: string): boolean {
  return UNIT_RE.test(word);
}
