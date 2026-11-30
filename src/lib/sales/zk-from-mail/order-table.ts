/**
 * Tabele zamówień z maila → linie zamówienia (czysta logika).
 * Pomiar (sekcja 11 planu): 4 z 30 zamówień to tabela HTML (nazwa · kod · ilość, czasem kolumna „dostawca”),
 * a w tekście maila każda komórka ląduje w osobnej linii. Dlatego tabela czytana jest z HTML (wiersze i komórki),
 * a w tekście — wiersz z tabulatorami albo kolumnami rozdzielonymi szerokimi odstępami.
 */

import { parseOrderLine, type ParsedOrderLine } from "./order-line";

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", oacute: "ó", Oacute: "Ó" };

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name] ?? m);
}

/** Wycina całe elementy script/style/head (z treścią), aż żaden nie zostanie — także zagnieżdżone i niedomknięte. */
export function dropHiddenElements(html: string): string {
  let s = html;
  for (;;) {
    const lower = s.toLowerCase();
    // Nazwa znacznika musi się skończyć („<head” nie łapie „<header”).
    const m = /<(script|style|head)(?=[\s>/]|$)/.exec(lower);
    if (!m) return s;
    const start = m.index;
    const close = lower.indexOf(`</${m[1]}`, start + 1);
    const end = close < 0 ? s.length : (lower.indexOf(">", close) + 1 || s.length);
    s = `${s.slice(0, start)} ${s.slice(end)}`;
  }
}

/**
 * Zdejmuje znaczniki przejściem po tekście (od „<” do „>” → rep), bez regexu, który da się obejść zagnieżdżeniem.
 * Niedomknięty znacznik na końcu („<script” bez „>”) znika razem z resztą tekstu.
 */
export function stripTags(html: string, rep: string): string {
  let out = "";
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) return out + html.slice(i);
    out += html.slice(i, lt);
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) return out;
    out += rep;
    i = gt + 1;
  }
  return out;
}

function cellText(html: string): string {
  return decode(stripTags(html.replace(/<br\s*\/?>/gi, " "), " ")).replace(/\s+/g, " ").trim();
}

/**
 * HTML maila → tekst z jedną linią na blok (akapit, nagłówek, element listy, <br>), komórki tabeli przez tabulator.
 * Wersja tekstowa z Gmaila jest łamana co ok. 76 znaków i zlewa pozycje („… 548 x5 Vertex” / „Orthoplast …”
 * — test wsteczny 20.11), a w HTML każda pozycja jest osobnym blokiem.
 */
export function htmlToBlockText(html: string): string {
  // Link do produktu w sklepie (mikran.pl/pl/id13592/…) niesie kod Mikran — znacznik zamieniany niżej na „kod N”.
  const withCodes = String(html ?? "").replace(/<a\b[^>]*href="https?:\/\/(?:www\.)?mikran\.pl\/pl\/id(\d{2,7})[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, "$2 \u27e6$1\u27e7");
  return decode(
    stripTags(
      dropHiddenElements(withCodes)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/?(p|div|h[1-6]|li|ul|ol|tr|table|tbody|thead|blockquote|section|article|header|footer)\b[^>]*>/gi, "\n")
        .replace(/<\/t[dh]>/gi, "\t"),
      ""
    )
  )
    .split("\n")
    .map((l) =>
      l
        // Kod z linku tylko, gdy w linii nie ma żadnego numeru 3–7 cyfr: link sklepu bywa rodziną produktu, a klient dopisuje
        // kod wariantu (test 20.11: link id13592 = MO 0, w linii „MO1 113592” — dopisany kod dał „Pewne” na zły wariant).
        .replace(/\s*\u27e6(\d+)\u27e7/g, (_, code: string) => (/(^|[^\d,.])\d{3,7}(?![\d\p{L},.])/u.test(l.replace(/\u27e6\d+\u27e7/g, "")) ? "" : ` kod ${code}`))
        .replace(/[ \u00a0]+/g, " ")
        .replace(/\s*\t\s*/g, "\t")
        .replace(/^\t+|\t+$/g, "")
        .trim()
    )
    .filter((l, i, all) => l || (i > 0 && all[i - 1]))
    .join("\n")
    .trim();
}

/**
 * Pozycje nagłówków cytowanej starszej wiadomości w HTML (Outlook/Gmail): „Od: … Wysłano/Data: …”, „From: … Sent: …”.
 * Tabele za nimi to poprzednie zamówienia — nie bierzemy ich. Nazwa nadawcy bywa linkiem
 * („Od: Jan &lt;<a href=mailto:…>jan@…</a>&gt;<br><b>Wysłano:</b>”), więc sprawdzamy tekst bez znaczników
 * (test wsteczny 20.11: bez tego do ZK weszło zamówienie sprzed miesiąca z cytatu).
 */
function quoteHeaderPositions(html: string): number[] {
  const out: number[] = [];
  for (const m of html.matchAll(/(?:^|[>\s*])(?:Od|From)\s*:/gi)) {
    const after = decode(stripTags(html.slice(m.index!, m.index! + 1500).replace(/<br\s*\/?>/gi, "\n"), " ")).replace(/[ \t]+/g, " ");
    if (/^\W*(?:Od|From)\s*:[^\n]{0,250}\n?(?:[^\n]{0,120}\n)?\s*\**\s*(?:Wysłano|Sent|Data|Date)\s*\**\s*:/i.test(after)) out.push(m.index!);
  }
  return out;
}

/** Wiersze (komórki tekstu) tabel z pierwszej części HTML zawierającej tabelę z towarami. */
export function htmlTableRows(html: string): string[][] {
  const src = String(html ?? "");
  const cuts = quoteHeaderPositions(src);
  const tables = [...src.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => ({ at: m.index!, html: m[0] }));
  const rowsOf = (t: string) =>
    [...t.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cellText(c[1]!)));
  // Pierwsza tabela z co najmniej dwoma wierszami towaru wyznacza wiadomość; dalej tylko tabele przed kolejnym cytatem.
  const first = tables.find((t) => rowsOf(t.html).filter((r) => tableRowToLine(r) != null).length >= 2);
  if (!first) return [];
  const nextCut = cuts.find((c) => c > first.at) ?? Infinity;
  return tables.filter((t) => t.at >= first.at && t.at < nextCut).flatMap((t) => rowsOf(t.html));
}

/** Komórki wiersza tekstowego: tabulatory albo co najmniej 3 spacje między kolumnami. */
export function textTableCells(line: string): string[] | null {
  const raw = String(line ?? "").replace(/ /g, " ");
  const byTab = raw.split("\t").map((c) => c.trim()).filter(Boolean);
  if (raw.includes("\t") && byTab.length >= 2) return byTab;
  const bySpaces = raw.trim().split(/\s{3,}/).map((c) => c.trim()).filter(Boolean);
  return bySpaces.length >= 3 ? bySpaces : null;
}

const OWN_BRAND_RE = /^mikran(?:\.pl)?$/i;
const UNIT_CELL_RE = /^(?:szt|sz|sztuk[aiy]?|op|opak|opakowanie|zestaw|kpl|pcs|kg|l)\.?$/i;
/** „2,000” z systemów magazynowych = 2 (trzy miejsca po przecinku to ułamek, nie tysiące). */
const QTY_CELL_RE = /^\d{1,4}(?:[.,]\d{1,3})?$/;
const CODE_CELL_RE = /^(?=.*\d)[\p{L}\d][\p{L}\d./-]{0,15}$/u;
const HEADER_RE = /^(?:lp\.?|l\.p\.|numer wiersza|nazwa produktu|nazwa|nazwa produktu|nazwa towaru|produkt|towar|opis|oznaczenie|kod|kod:|kod produktu|symbol|indeks|numer katalogowy|nr kat\.?|ilo[śs][ćc]:?|qty|quantity|j\.?\s?m\.?|jednostka|cena(?: netto| brutto)?|warto[śs][ćc](?: netto| brutto)?|vat)$/i;
const SHADE_RE = /\b([ABCD][1-4](?:[.,]5)?)\b/gi;

export function isTableHeaderRow(cells: string[]): boolean {
  return cells.filter((c) => HEADER_RE.test(c.trim())).length >= 2;
}

/** Kolumny tabeli wg nagłówka — PO z systemu zakupowego ma Lp., cenę i wartość, których nie wolno wziąć za kod ani ilość. */
type ColumnRole = "lp" | "name" | "code" | "qty" | "unit" | "money" | "other";
/** `optional`: kolumna bywa pusta (opis, uwagi, kod kreskowy) — wiersz ma wtedy o tyle komórek mniej. */
export type TableColumns = { roles: ColumnRole[]; optional: boolean[]; money: boolean };

function columnRole(header: string, hasName: boolean): ColumnRole {
  const c = header.trim().toLowerCase();
  if (/^(lp\.?|l\.p\.)$|numer wiersza|^nr wiersza/.test(c)) return "lp";
  if (/cena|warto|kwota|price|netto|brutto|vat/.test(c)) return "money";
  if (/kod|symbol|indeks|numer katalogowy|nr kat|^ref|oznaczenie/.test(c)) return "code";
  if (/ilo[śs][ćc]|qty|quantity/.test(c)) return "qty";
  if (/^j\.?\s?m\.?$|jednostka|unit/.test(c)) return "unit";
  if (/nazwa|produkt|towar/.test(c)) return "name";
  if (/opis|uwagi/.test(c)) return hasName ? "other" : "name";
  return "other";
}

const OPTIONAL_HEADER_RE = /opis|uwagi|kod kreskowy|ean/i;

export function tableColumnsFromHeader(cells: string[]): TableColumns | null {
  if (!isTableHeaderRow(cells)) return null;
  const hasName = cells.some((c) => /nazwa|produkt|towar/i.test(c));
  const roles = cells.map((c) => columnRole(c, hasName));
  if (!roles.includes("name") || !(roles.includes("qty") || roles.includes("code"))) return null;
  const optional = cells.map((c, i) => OPTIONAL_HEADER_RE.test(c) && roles[i] !== "name");
  return { roles, optional, money: roles.includes("money") };
}

/** Wiersz pasuje do nagłówka tabeli (ta sama liczba kolumn, ewentualnie bez pustych opcjonalnych). */
export function rowFitsColumns(cells: string[], columns: TableColumns): boolean {
  return !isTableHeaderRow(cells) && rowRoles(cells, columns) != null;
}

/**
 * PDF: nazwa w komórce zawija się na kolejne linie („KALKA OKLUZYJNA” / „ECOSPRAY” / „ZIELONA 75ML 238”).
 * Pierwszą komórkę takich linii doklejamy do nazwy wiersza nad nimi; linia z kilkoma komórkami (stopka: waluta, suma) kończy tabelę.
 */
export function joinWrappedTableRows(lines: string[]): string[] {
  const out: string[] = [];
  let columns: TableColumns | null = null;
  let open: { at: number; cells: string[]; nameIdx: number } | null = null;
  for (const line of lines) {
    const cells = textTableCells(line);
    const header = cells ? tableColumnsFromHeader(cells) : null;
    if (header) {
      columns = header;
      open = null;
      out.push(line);
      continue;
    }
    const roles = columns && cells ? rowRoles(cells, columns) : null;
    if (roles) {
      open = { at: out.length, cells: [...cells!], nameIdx: roles.indexOf("name") };
      out.push(line);
      continue;
    }
    const first = line.split("\t")[0]!.trim();
    const wrap = open && open.nameIdx >= 0 && line.split("\t").length <= 2 && /\p{L}/u.test(first) && !first.includes("@") && !/:\s*$/.test(first);
    if (wrap) {
      open!.cells[open!.nameIdx] = `${open!.cells[open!.nameIdx]} ${first}`;
      out[open!.at] = open!.cells.join("\t");
      continue;
    }
    if ((cells?.length ?? 0) >= 3) open = null;
    out.push(line);
  }
  return out;
}

/** Role komórek wiersza: jak w nagłówku albo bez pustych kolumn „Opis”/„Uwagi”. null = wiersz nie pasuje. */
function rowRoles(cells: string[], columns: TableColumns): ColumnRole[] | null {
  if (cells.length === columns.roles.length) return columns.roles;
  const withoutOptional = columns.roles.filter((_, i) => !columns.optional[i]);
  return cells.length === withoutOptional.length ? withoutOptional : null;
}

const DATE_RE = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$|^\d{4}-\d{2}-\d{2}$/;

/** Wiersz tabeli → linia zamówienia. null = nagłówek, stopka, pusty albo bez towaru. */
export function tableRowToLine(cells: string[], columns?: TableColumns | null): ParsedOrderLine | null {
  // Wiersz pasujący do nagłówka: kolumny z nagłówka (nie zgadujemy, która liczba to ilość, a która Lp. albo cena).
  const roles = columns && !isTableHeaderRow(cells) ? rowRoles(cells, columns) : null;
  if (roles) {
    const of = (role: ColumnRole) => cells.map((c, i) => (roles[i] === role ? c.trim() : "")).filter(Boolean);
    const name = of("name").join(" ");
    if (name.replace(/[^\p{L}]/gu, "").length >= 4) {
      const textCells = cells.map((c) => c.trim()).filter((c) => c && !OWN_BRAND_RE.test(c));
      return buildRow(textCells, name, of("qty")[0] ?? null, of("code"), of("unit")[0] ?? null);
    }
  }
  const cs = cells.map((c) => c.trim()).filter((c) => c && !OWN_BRAND_RE.test(c));
  if (cs.length < 2 || isTableHeaderRow(cs)) return null;
  const nameIdx = cs.reduce((best, c, i) => (c.replace(/[^\p{L}]/gu, "").length > cs[best]!.replace(/[^\p{L}]/gu, "").length ? i : best), 0);
  const name = cs[nameIdx]!;
  if (name.replace(/[^\p{L}]/gu, "").length < 4) return null;
  // Tabela z kolumną ceny, ale wiersz nie pasuje do nagłówka (pusta albo zlana komórka): kwoty z groszami to nie ilość ani kod.
  const rest = cs.filter((c, i) => i !== nameIdx && !(columns?.money && /^\d+[.,]\d{2}$/.test(c)));
  const unitCell = rest.find((c) => UNIT_CELL_RE.test(c)) ?? null;
  // Ilość: ostatnia komórka liczbowa albo z jednostką („1 opakowanie (5szt)”, „2 opakowania (po 20szt)”).
  const qtyIdx = [...rest.keys()].reverse().find((i) => {
    const c = rest[i]!;
    return c !== unitCell && (QTY_CELL_RE.test(c) || /^\d{1,4}\s*\p{L}/u.test(c) || /^op\b/i.test(c));
  });
  const qtyCell = qtyIdx != null ? rest[qtyIdx]! : null;
  // Kod: najpierw komórka z co najmniej 3 znakami — 1–2 cyfry to zwykle Lp. wiersza.
  const codeOk = (c: string, i: number) => i !== qtyIdx && c !== unitCell && CODE_CELL_RE.test(c) && !DATE_RE.test(c);
  const codeCell = rest.find((c, i) => codeOk(c, i) && c.length >= 3) ?? rest.find(codeOk) ?? null;
  return buildRow(cs, name, qtyCell, codeCell ? [codeCell] : [], unitCell);
}

function buildRow(cs: string[], name: string, qtyCell: string | null, codeCells: string[], unitCell: string | null): ParsedOrderLine | null {
  const codeCell = codeCells[0] ?? null;
  const fromQty = qtyCell ? parseOrderLine(QTY_CELL_RE.test(qtyCell) ? `x ${qtyCell}` : qtyCell) : null;
  let quantity = fromQty?.quantity ?? (qtyCell && QTY_CELL_RE.test(qtyCell) ? Number(qtyCell.replace(",", ".")) : null);
  // „Op 3L po 5szt” — opakowanie bez liczby = 1 op.
  if (quantity == null && qtyCell && /^op\b/i.test(qtyCell)) quantity = 1;
  if (quantity == null && !codeCell) return null;
  const fromName = parseOrderLine(name);
  const shades = [...new Set([...name.matchAll(SHADE_RE)].map((m) => m[1]!.toUpperCase()))];
  // „Dentin 20g B1, D2 · 2” — ilość równa liczbie odcieni = po 1 szt. każdego (3 z 3 w pomiarze).
  const variants =
    fromName.variants.length > 0
      ? fromName.variants
      : shades.length >= 2 && quantity === shades.length
        ? shades.map((label) => ({ label, quantity: 1 }))
        : [];
  return {
    text: cs.join(" · "),
    name: fromName.name || name,
    quantity: variants.length ? null : quantity,
    unit: fromQty?.unit ?? (unitCell ? unitCell.toLowerCase().replace(/\.$/, "").replace(/^sz$/, "szt") : null),
    codes: [...new Set([...codeCells, ...fromName.codes])],
    variants,
    eachVariantQuantity: fromName.eachVariantQuantity,
    packNote: fromQty?.packNote ?? fromName.packNote,
  };
}
