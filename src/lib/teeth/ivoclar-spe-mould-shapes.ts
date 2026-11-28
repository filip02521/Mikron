import type { TeethKind } from "@/lib/teeth/teeth-catalog-types";
import type { TeethMouldShapeGroup } from "@/lib/teeth/teeth-mould-shape-groups";
import {
  ORTHOTYP_DCL_POSTERIOR_LEGACY,
  ORTHOTYP_DCL_POSTERIOR_TYP_LOWER,
  ORTHOTYP_DCL_POSTERIOR_TYP_UPPER,
} from "@/lib/teeth/ivoclar-orthotyp-dcl-mould-shapes";
import { VIVODENT_S_CHART_ANTERIOR } from "@/lib/teeth/ivoclar-vivodent-dcl-mould-shapes";

/**
 * SR Vivodent S PE / SR Orthotyp S PE — ta sama karta Ivoclar co S DCL (688409).
 * Przody: fasony z karty (grupy jak Vivodent DCL), bez kodów legacy OnTime.
 * Boki: N3–N6 góra/dół; Ortholingual (LU/LL) jest tylko w S DCL.
 */
export const VIVODENT_SPE_ANTERIOR = VIVODENT_S_CHART_ANTERIOR;

export const ORTHOTYP_SPE_POSTERIOR = [
  ...ORTHOTYP_DCL_POSTERIOR_TYP_UPPER,
  ...ORTHOTYP_DCL_POSTERIOR_TYP_LOWER,
  ...ORTHOTYP_DCL_POSTERIOR_LEGACY,
] as const;

export function ivoclarOrthotypSpeMouldShapeGroups(kind: TeethKind): TeethMouldShapeGroup[] {
  if (kind !== "posterior") return [];
  return [
    { shapeId: "upper", label: "Orthotyp górna", hint: "N*U", moulds: ORTHOTYP_DCL_POSTERIOR_TYP_UPPER },
    { shapeId: "lower", label: "Orthotyp dolna", hint: "N*L", moulds: ORTHOTYP_DCL_POSTERIOR_TYP_LOWER },
  ];
}
