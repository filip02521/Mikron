/**
 * PDF z zamówieniem klienta → tekst z wierszami tabeli (decyzja 9: biblioteka, bez AI).
 * Pomiar II: 4 z 30 zamówień to PDF z systemu zakupowego (nazwa · numer katalogowy · ilość · j.m.).
 * Kolumny rozdzielamy tabulatorem po szerokiej przerwie między fragmentami tekstu — dalej ten sam parser co tabele w mailu.
 */

import { extractTextItems } from "unpdf";
import { isTableHeaderRow } from "./order-table";

export type PdfTextItem = { str: string; x: number; y: number; width: number; fontSize: number };

/** Większy PDF to raczej katalog albo skan niż zamówienie. */
export const ZK_PDF_MAX_BYTES = 8 * 1024 * 1024;
export const ZK_PDF_MAX_PAGES = 10;

type PdfRow = { y: number; size: number; items: PdfTextItem[] };

/** Linia z fragmentów; szeroka przerwa = nowa kolumna (tabulator). */
function rowText(r: PdfRow): string {
  const sorted = [...r.items].sort((a, b) => a.x - b.x);
  let out = "";
  let end: number | null = null;
  for (const it of sorted) {
    if (end != null) {
      const gap = it.x - end;
      const size = it.fontSize || r.size;
      // Spacje między słowami są w środku fragmentu; przerwa ≥ pół wysokości litery to już inna komórka.
      out += gap > size * 0.5 ? "\t" : gap > size * 0.15 && !out.endsWith(" ") && !it.str.startsWith(" ") ? " " : "";
    }
    out += it.str;
    end = it.x + it.width;
  }
  return out.replace(/[ \u00a0]+/g, " ").trim();
}

/**
 * Nagłówek tabeli na kilku piętrach („Numer / Kod kreskowy / katalogowy”): komórki łączymy po kolumnach
 * (nachodzące na siebie zakresy x), od góry do dołu. Tylko gdy złączony wiersz wygląda na nagłówek.
 */
function mergedHeader(block: PdfRow[]): string | null {
  const items = block.flatMap((r) => r.items.map((it) => ({ ...it, y: r.y })));
  const cols: Array<{ x0: number; x1: number; parts: Array<{ y: number; x: number; str: string }> }> = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const col = cols.find((c) => it.x <= c.x1 + 2 && it.x + it.width >= c.x0 - 2);
    if (col) {
      col.x0 = Math.min(col.x0, it.x);
      col.x1 = Math.max(col.x1, it.x + it.width);
      col.parts.push({ y: it.y, x: it.x, str: it.str });
    } else cols.push({ x0: it.x, x1: it.x + it.width, parts: [{ y: it.y, x: it.x, str: it.str }] });
  }
  const cells = cols
    .sort((a, b) => a.x0 - b.x0)
    .map((c) => c.parts.sort((a, b) => b.y - a.y || a.x - b.x).map((p) => p.str.trim()).filter(Boolean).join(" "));
  return isTableHeaderRow(cells) ? cells.join("\t") : null;
}

/** Fragmenty jednej strony → linie; szeroka przerwa w linii = nowa kolumna (tabulator). */
export function pdfItemsToLines(items: PdfTextItem[]): string[] {
  const parts = items.filter((i) => i.str.trim());
  const rows: Array<{ y: number; size: number; items: PdfTextItem[] }> = [];
  for (const it of [...parts].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(r.y - it.y) <= Math.max(2, Math.min(r.size, it.fontSize) * 0.4));
    if (row) row.items.push(it);
    else rows.push({ y: it.y, size: it.fontSize || 10, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    // Piętra nagłówka: 2–4 kolejne bliskie linie bez cyfr, po kilka fragmentów.
    const block: PdfRow[] = [];
    for (let j = i; j < Math.min(rows.length, i + 4); j++) {
      const r = rows[j]!;
      const prev = block.at(-1);
      if (r.items.length < 2 || /\d/.test(r.items.map((it) => it.str).join("")) || (prev && prev.y - r.y > prev.size * 1.8)) break;
      block.push(r);
    }
    // Wiersz danych prawie zawsze ma cyfrę (ilość), więc blok bez cyfr to nagłówek albo tekst — rozstrzyga mergedHeader.
    const header = block.length >= 2 ? mergedHeader(block) : null;
    if (header) {
      out.push(header);
      i += block.length - 1;
    } else out.push(rowText(rows[i]!));
  }
  return out    .filter(Boolean);
}

/** Tekst PDF-a do analizy zamówienia. null = nie da się odczytać (uszkodzony, zaszyfrowany, sam skan bez tekstu). */
export async function pdfOrderText(data: Uint8Array): Promise<string | null> {
  if (data.byteLength > ZK_PDF_MAX_BYTES) return null;
  try {
    const { items } = await extractTextItems(new Uint8Array(data));
    const text = items
      .slice(0, ZK_PDF_MAX_PAGES)
      .map((page) => pdfItemsToLines(page).join("\n"))
      .join("\n")
      .trim();
    return text || null;
  } catch {
    return null;
  }
}
