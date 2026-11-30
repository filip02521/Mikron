/**
 * Zdjęcie zamówienia → pozycje (decyzja 9: obrazy przez Gemini). Pomiar II: 11 z 30 zamówień tylko na obrazku
 * (zrzut koszyka, zdjęcia odręcznych kartek z WhatsApp). AI tylko przepisuje linie — towar wybiera dopasowanie,
 * a każda pozycja ze zdjęcia jest „do sprawdzenia” (ręczny odczyt w pomiarze pomylił 2 ilości na jednym zdjęciu).
 */

import { Type } from "@google/genai";
import { callCustomsGemini, type GeminiPart } from "@/lib/customs/customs-ai";
import { parseOrderLine } from "./order-line";
import { toMailLine, type ParsedMailLine } from "./parse";

/** Gemini przyjmuje do 20 MB w zapytaniu; zdjęcie z telefonu po zmniejszeniu w przeglądarce ma < 1 MB. */
export const ZK_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const ZK_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
/** Więcej linii z jednego zdjęcia to raczej cennik albo katalog niż zamówienie. */
const MAX_IMAGE_LINES = 60;

export const ORDER_IMAGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    lines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING, description: "Linia dokładnie tak, jak jest napisana na obrazie" },
          name: { type: Type.STRING, description: "Nazwa towaru bez kodu i ilości" },
          code: { type: Type.STRING, description: "Kod, symbol, REF lub numer katalogowy z linii; pusty, gdy go nie ma" },
          quantity: { type: Type.NUMBER, nullable: true, description: "Ilość; null, gdy nieczytelna albo jej nie ma" },
          unit: { type: Type.STRING, description: "Jednostka (szt, op, kpl), pusta, gdy jej nie ma" },
        },
        required: ["text", "name"],
      },
    },
  },
  required: ["lines"],
} as const;

export const ORDER_IMAGE_PROMPT = `To zdjęcie albo zrzut ekranu zamówienia od klienta firmy sprzedającej materiały dentystyczne:
odręczna kartka, wydruk, zrzut koszyka ze sklepu internetowego albo strony produktu. Tekst może być po polsku lub po angielsku.
Wypisz każdą zamawianą pozycję jako osobną linię:
- text: linia dokładnie tak, jak jest na obrazie (bez poprawiania);
- name: nazwa towaru bez kodu i ilości;
- code: kod, symbol, REF albo numer katalogowy, tylko jeśli jest na obrazie — nie zgaduj i nie dopisuj;
- quantity: ilość jako liczba; jeśli jest nieczytelna albo jej nie ma, podaj null (nie zgaduj);
- unit: jednostka, jeśli jest.
Pomiń nagłówki, adresy, podpisy, ceny i sumy. Jeśli na obrazie nie ma zamówienia, zwróć pustą listę.`;

export type ImageOrderLine = {
  text: string;
  name: string;
  code: string;
  quantity: number | null;
  unit: string;
};

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

/**
 * Odpowiedź Gemini → linie; odrzuca puste i niepoprawne pola, ilość ≤ 0 = brak ilości.
 * Bez położenia linii na obrazie: w teście 20.11 prostokąty od AI rozjeżdżały się o linię w dół kartki — wycinek pokazywałby złą linię.
 */
export function parseOrderImageExtraction(raw: unknown): ImageOrderLine[] {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rows = Array.isArray(obj.lines) ? obj.lines : [];
  const out: ImageOrderLine[] = [];
  for (const r of rows.slice(0, MAX_IMAGE_LINES)) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const text = str(row.text);
    const name = str(row.name) || text;
    if (!text && !name) continue;
    const q = typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity > 0 ? row.quantity : null;
    out.push({ text: text || name, name, code: str(row.code), quantity: q, unit: str(row.unit).toLowerCase() });
  }
  return out;
}

/** Linie ze zdjęcia → linie do dopasowania (kod i ilość z odczytu AI, nazwa oczyszczona jak w mailu). */
export function imageLinesToMailLines(lines: ImageOrderLine[], source: string): ParsedMailLine[] {
  return lines.map((l) => {
    const fromName = parseOrderLine(l.name);
    const code = l.code.replace(/^(?:ref|kod|nr kat\.?)\s*[:.]?\s*/i, "").trim();
    return toMailLine(
      {
        ...fromName,
        text: l.text,
        quantity: fromName.variants.length ? null : l.quantity,
        unit: l.unit || fromName.unit,
        codes: [...new Set([...(code ? [code] : []), ...fromName.codes])],
      },
      { source, fromImage: true }
    );
  });
}

/** Odczyt zdjęcia przez Gemini. Rzuca błąd AI (brak klucza, limit, przeciążenie) — komunikat daje userFacingCustomsAiError. */
export async function readOrderImage(data: Uint8Array, mimeType: string): Promise<ImageOrderLine[]> {
  const parts: GeminiPart[] = [{ text: ORDER_IMAGE_PROMPT }, { inlineData: { data: Buffer.from(data).toString("base64"), mimeType } }];
  return parseOrderImageExtraction(await callCustomsGemini(parts, ORDER_IMAGE_SCHEMA));
}
