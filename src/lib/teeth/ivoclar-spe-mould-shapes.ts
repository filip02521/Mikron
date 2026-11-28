import type { TeethKind } from "@/lib/teeth/teeth-catalog-types";
import type { TeethMouldShapeGroup, TeethMouldShapeId } from "@/lib/teeth/teeth-mould-shape-groups";
import {
  ORTHOTYP_DCL_POSTERIOR_LEGACY,
  ORTHOTYP_DCL_POSTERIOR_TYP_LOWER,
  ORTHOTYP_DCL_POSTERIOR_TYP_UPPER,
} from "@/lib/teeth/ivoclar-orthotyp-dcl-mould-shapes";

/**
 * SR Vivodent S PE / SR Orthotyp S PE — karta fasonów Ivoclar „Tooth mould chart
 * SR Vivodent / SR Orthotyp / SR Ortholingual S PE / S DCL” (688409, 2017 i 2023).
 * Kształty wg ikon tabeli kombinacji: ▲ trójkątne, ● owalne, ■ kwadratowe.
 * Ortholingual (LU/LL) jest tylko w S DCL — w S PE go nie ma.
 */

/** Górne — trójkątne (▲). */
export const VIVODENT_SPE_UPPER_TRIANGULAR = ["A22", "A42", "A25", "A26", "A27", "A68"] as const;

/** Górne — owalne (●). */
export const VIVODENT_SPE_UPPER_OVAL = ["A44", "A54", "A14"] as const;

/** Górne — kwadratowe (■). */
export const VIVODENT_SPE_UPPER_SQUARE = ["A11", "A13", "A12", "A24B", "A66", "A15", "A17"] as const;

/** Dolne przody. */
export const VIVODENT_SPE_LOWER_ANTERIOR = ["A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"] as const;

export const VIVODENT_SPE_ANTERIOR = [
  ...VIVODENT_SPE_UPPER_TRIANGULAR,
  ...VIVODENT_SPE_UPPER_OVAL,
  ...VIVODENT_SPE_UPPER_SQUARE,
  ...VIVODENT_SPE_LOWER_ANTERIOR,
] as const;

/** Boki Orthotyp S PE: N3–N6 góra/dół (te same fasony co S DCL, bez Ortholingual). */
export const ORTHOTYP_SPE_POSTERIOR = [
  ...ORTHOTYP_DCL_POSTERIOR_TYP_UPPER,
  ...ORTHOTYP_DCL_POSTERIOR_TYP_LOWER,
  ...ORTHOTYP_DCL_POSTERIOR_LEGACY,
] as const;

const VIVODENT_SPE_SHAPE_LOOKUP: ReadonlyMap<string, TeethMouldShapeId> = new Map([
  ...VIVODENT_SPE_UPPER_TRIANGULAR.map((m) => [m, "triangular"] as const),
  ...VIVODENT_SPE_UPPER_OVAL.map((m) => [m, "oval"] as const),
  ...VIVODENT_SPE_UPPER_SQUARE.map((m) => [m, "square"] as const),
  ...VIVODENT_SPE_LOWER_ANTERIOR.map((m) => [m, "lower"] as const),
]);

export function ivoclarVivodentSpeMouldShapeGroups(kind: TeethKind): TeethMouldShapeGroup[] {
  if (kind !== "anterior") return [];
  return [
    { shapeId: "triangular", label: "Trójkątne", hint: "Górne · ▲", moulds: VIVODENT_SPE_UPPER_TRIANGULAR },
    { shapeId: "square", label: "Kwadratowe", hint: "Górne · ■", moulds: VIVODENT_SPE_UPPER_SQUARE },
    { shapeId: "oval", label: "Owalne", hint: "Górne · ●", moulds: VIVODENT_SPE_UPPER_OVAL },
    { shapeId: "lower", label: "Dolne", hint: "A3-A10", moulds: VIVODENT_SPE_LOWER_ANTERIOR },
  ];
}

export function inferIvoclarVivodentSpeShapeId(mould: string): TeethMouldShapeId {
  return VIVODENT_SPE_SHAPE_LOOKUP.get(mould.trim().toUpperCase()) ?? "all";
}

export function ivoclarOrthotypSpeMouldShapeGroups(kind: TeethKind): TeethMouldShapeGroup[] {
  if (kind !== "posterior") return [];
  return [
    { shapeId: "upper", label: "Orthotyp górna", hint: "N*U", moulds: ORTHOTYP_DCL_POSTERIOR_TYP_UPPER },
    { shapeId: "lower", label: "Orthotyp dolna", hint: "N*L", moulds: ORTHOTYP_DCL_POSTERIOR_TYP_LOWER },
  ];
}
