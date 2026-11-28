import type { TeethKind } from "@/lib/teeth/teeth-catalog-types";
import type { TeethMouldShapeGroup, TeethMouldShapeId } from "@/lib/teeth/teeth-mould-shape-groups";

/**
 * Karta fasonów SR Vivodent S PE / S DCL (Ivoclar 688409, wydania 2017 i 2023; PDF przy towarze 13267).
 * Oba warianty mają te same fasony. Kształt wg ikon tabeli kombinacji: ▲ trójkątne, ● owalne, ■ kwadratowe
 * (kolejność w grupie: rozmiar Small → Large).
 */

/** Górne — trójkątne (▲). */
export const VIVODENT_DCL_UPPER_TRIANGULAR = ["A22", "A42", "A25", "A26", "A27", "A68"] as const;

/** Górne — owalne (●). */
export const VIVODENT_DCL_UPPER_OVAL = ["A44", "A54", "A14"] as const;

/** Górne — kwadratowe (■). */
export const VIVODENT_DCL_UPPER_SQUARE = ["A11", "A13", "A12", "A24B", "A66", "A15", "A17"] as const;

/** Dolne przody. */
export const VIVODENT_DCL_LOWER_ANTERIOR = [
  "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10",
] as const;

/**
 * Kody spoza karty S DCL (starsza lista OnTime) — przyjmowane w starych listach i z OCR,
 * ale nie pokazywane w wyborze fasonu.
 */
export const VIVODENT_DCL_LEGACY_UPPER = ["A24", "A32", "A36", "A41", "A56"] as const;

/** Fasony z karty Ivoclar (bez legacy) — wspólne dla S DCL i S PE. */
export const VIVODENT_S_CHART_ANTERIOR = [
  ...VIVODENT_DCL_UPPER_TRIANGULAR,
  ...VIVODENT_DCL_UPPER_OVAL,
  ...VIVODENT_DCL_UPPER_SQUARE,
  ...VIVODENT_DCL_LOWER_ANTERIOR,
] as const;

export const VIVODENT_DCL_ANTERIOR = [
  ...VIVODENT_S_CHART_ANTERIOR,
  ...VIVODENT_DCL_LEGACY_UPPER,
] as const;

const VIVODENT_DCL_SHAPE_LOOKUP: ReadonlyMap<string, TeethMouldShapeId> = new Map([
  ...VIVODENT_DCL_UPPER_TRIANGULAR.map((m) => [m, "triangular"] as const),
  ...VIVODENT_DCL_UPPER_OVAL.map((m) => [m, "oval"] as const),
  ...VIVODENT_DCL_UPPER_SQUARE.map((m) => [m, "square"] as const),
  ...VIVODENT_DCL_LOWER_ANTERIOR.map((m) => [m, "lower"] as const),
]);

export function ivoclarVivodentDclMouldShapeGroups(kind: TeethKind): TeethMouldShapeGroup[] {
  if (kind !== "anterior") return [];

  return [
    { shapeId: "triangular", label: "Trójkątne", hint: "Górne · ▲", moulds: VIVODENT_DCL_UPPER_TRIANGULAR },
    { shapeId: "square", label: "Kwadratowe", hint: "Górne · ■", moulds: VIVODENT_DCL_UPPER_SQUARE },
    { shapeId: "oval", label: "Owalne", hint: "Górne · ●", moulds: VIVODENT_DCL_UPPER_OVAL },
    { shapeId: "lower", label: "Dolne", hint: "A3-A10", moulds: VIVODENT_DCL_LOWER_ANTERIOR },
  ];
}

export function inferIvoclarVivodentDclShapeId(mould: string): TeethMouldShapeId {
  return VIVODENT_DCL_SHAPE_LOOKUP.get(mould.trim().toUpperCase()) ?? "all";
}
