import type { TeethKind, TeethProductLine } from "@/lib/teeth/teeth-catalog";
import { TEETH_KIND_LABELS, teethProductLineLabel } from "@/lib/teeth/teeth-catalog";
import type { TeethJawMode } from "@/lib/teeth/teeth-mould-shape-groups";
import { productLineEncodesJawInMould } from "@/lib/teeth/teeth-mould-shape-groups";
import { polishPluralWord } from "@/lib/email/polish-plural";
import { plKlapka } from "@/lib/ui/polish-plurals";

export const TEETH_SECTION_LABELS = TEETH_KIND_LABELS;
export const TEETH_DUAL_KIND_LABELS = TEETH_KIND_LABELS;

export const TEETH_SINGLE_MODAL_TITLE_HINT_DEFAULT =
  "Uzupełnij listę z kartki klienta. U przodów fason koduje szczękę (np. dolne kody 00-011); u boków wybierz szczękę - „Oba” tworzy dwie pozycje.";

/** Podpowiedź w nagłówku modala listy — zależna od linii produktowej. */
export function teethSingleModalTitleHint(productLine?: TeethProductLine | null): string {
  if (productLine === "ivoclar_phonares_ii") {
    return "Phonares II: przody Soft (S*) / Bold (B*) / dolne L* - bez wyboru szczęki. Boki Typ (NU/NL) lub Lingual (LU/LL) - szczęka z litery w fasonie.";
  }
  if (productLine === "ivoclar_vivodent_dcl") {
    return "Vivodent S DCL: przody trójkątne / owalne / kwadratowe lub dolne A3-A10 - bez pola szczęki. W trybie dual uzupełnij też boki Orthotyp (N*U/N*L - szczęka z fasonu).";
  }
  if (productLine === "ivoclar_orthotyp_dcl") {
    return "Orthotyp S DCL: boki Orthotyp (N*U = góra, N*L = dół) lub Lingual (LU*/LL*) - szczęka wynika z fasonu, bez osobnego wyboru.";
  }
  if (productLine === "ivoclar_vivodent_pe") {
    return "Vivodent S PE: kolory PE (Chromascop, np. 130/2A), przody trójkątne / owalne / kwadratowe lub dolne A3-A10 - bez pola szczęki. W trybie dual uzupełnij też boki Orthotyp S PE.";
  }
  if (productLine === "ivoclar_orthotyp_pe") {
    return "Orthotyp S PE: kolory PE (Chromascop), boki N*U = góra, N*L = dół - szczęka wynika z fasonu. Lingual jest tylko w S DCL.";
  }
  return TEETH_SINGLE_MODAL_TITLE_HINT_DEFAULT;
}

/** @deprecated Użyj {@link teethSingleModalTitleHint}. */
export const TEETH_SINGLE_MODAL_TITLE_HINT = TEETH_SINGLE_MODAL_TITLE_HINT_DEFAULT;

export const TEETH_DUAL_CARD_HINT =
  "W jednym oknie uzupełnisz przednie i boczne - przełącz typ w modalu listy. Pozycje w prośbie powstaną automatycznie.";

export const TEETH_DUAL_EMPTY_SECTIONS =
  "Dodaj co najmniej jedną pozycję - wybierz typ Przednie lub Boczne i uzupełnij listę.";

export const TEETH_DUAL_MODAL_TITLE_HINT =
  "Przełącz typ i uzupełnij listy z kartki - u przodów bez pola szczęki; u Orthotyp/Phonares szczęka jest w fasonie (U/L).";

export const TEETH_BUILDER_BOTH_JAW_HINT =
  "„Oba” doda dwie pozycje na liście (góra i dół) z tą samą ilością.";

export const TEETH_BUILDER_EMPTY_LIST_TITLE = "Brak pozycji na liście";

export function teethBuilderEmptyListExample(
  kind: TeethKind,
  productLine?: TeethProductLine | null,
): string {
  if (productLine === "wiedent_estetic" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · 32 × 4 klapki";
  }
  if (productLine === "wiedent_classic" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · 402 × 4 klapki";
  }
  if (productLine === "wiedent_almamiss" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · 210 × 4 klapki";
  }
  if (productLine === "dentex_amberlux" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · 3 × 4 klapki";
  }
  if (productLine === "major_super_lux" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · 50 × 4 klapki";
  }
  if (productLine === "ivoclar_phonares_ii" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · S61 × 4 klapki (Soft) lub L50 (dolne).";
  }
  if (productLine === "ivoclar_phonares_ii" && kind === "posterior") {
    return "Dodaj pierwszą pozycję - np. A2 · NU5 × 2 klapki (Typ, U=góra) lub LU5 (Lingual).";
  }
  if (productLine === "ivoclar_vivodent_dcl" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · A25 × 4 klapki (trójkątne) lub A7 (dolne).";
  }
  if (productLine === "ivoclar_orthotyp_dcl" && kind === "posterior") {
    return "Dodaj pierwszą pozycję - np. A2 · N5U × 2 klapki (góra) lub N5L (dół) / LU5 (Lingual).";
  }
  if (productLine === "ivoclar_vivodent_pe" && kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. 130/2A · A25 × 4 klapki lub A7 (dolne).";
  }
  if (productLine === "ivoclar_orthotyp_pe" && kind === "posterior") {
    return "Dodaj pierwszą pozycję - np. 130/2A · N5U × 2 klapki (góra) lub N5L (dół).";
  }
  if (kind === "anterior") {
    return "Dodaj pierwszą pozycję - np. A2 · S61 × 4 klapki";
  }
  return "Dodaj pierwszą pozycję - np. A2 · 60 · góra × 2 klapki";
}

export type TeethDualSectionStatus = { hasItems: boolean; complete: boolean };

export type TeethBuilderStep = {
  number: number;
  label: string;
  done: boolean;
  stepKey?: string;
};

export function teethBuilderJawStepDone(
  jawMode: TeethJawMode | null | undefined,
  jaw: "upper" | "lower" | null | undefined,
): boolean {
  return (
    jawMode === "both" ||
    jawMode === "upper" ||
    jawMode === "lower" ||
    jaw === "upper" ||
    jaw === "lower"
  );
}

export function teethBuilderSteps(input: {
  kind: TeethKind | null;
  color: string;
  mould: string | null | undefined;
  jawMode?: TeethJawMode | null;
  jaw?: "upper" | "lower" | null;
  includeKindStep?: boolean;
  kindSelected?: boolean;
  productLine?: TeethProductLine | null;
}): TeethBuilderStep[] {
  const steps: TeethBuilderStep[] = [];
  let n = 1;

  if (input.includeKindStep) {
    steps.push({ number: n++, label: "Typ", done: input.kindSelected ?? !!input.kind, stepKey: "kind" });
  }

  steps.push({ number: n++, label: "Kolor", done: !!input.color.trim(), stepKey: "color" });
  steps.push({ number: n++, label: "Kształt · fason", done: !!input.mould?.trim(), stepKey: "mould" });

  if (input.kind === "posterior" && !productLineEncodesJawInMould(input.productLine)) {
    steps.push({
      number: n++,
      label: "Szczęka",
      done: teethBuilderJawStepDone(input.jawMode, input.jaw),
      stepKey: "jaw",
    });
  }

  steps.push({ number: n, label: "Ilość", done: false, stepKey: "quantity" });
  return steps;
}

export function teethBuilderQuantityStepNumber(
  kind: TeethKind | null,
  productLine?: TeethProductLine | null,
): number {
  if (kind === "posterior" && !productLineEncodesJawInMould(productLine)) return 4;
  return 3;
}

export function teethDualSaveReady(
  anterior: TeethDualSectionStatus,
  posterior: TeethDualSectionStatus,
): boolean {
  if (!anterior.hasItems && !posterior.hasItems) return false;
  if (anterior.hasItems && !anterior.complete) return false;
  if (posterior.hasItems && !posterior.complete) return false;
  return true;
}

export function teethDualSaveBlockReason(
  anterior: TeethDualSectionStatus,
  posterior: TeethDualSectionStatus,
): string | null {
  if (teethDualSaveReady(anterior, posterior)) return null;
  if (!anterior.hasItems && !posterior.hasItems) return TEETH_DUAL_EMPTY_SECTIONS;
  if (anterior.hasItems && !anterior.complete) {
    return teethDualIncompleteSectionMessage("anterior");
  }
  if (posterior.hasItems && !posterior.complete) {
    return teethDualIncompleteSectionMessage("posterior");
  }
  return null;
}

export function teethDualIncompleteSectionMessage(kind: TeethKind): string {
  return `Uzupełnij wszystkie pozycje na liście typu ${TEETH_DUAL_KIND_LABELS[kind]}.`;
}

export function teethDualMissingRegistryProductMessage(
  kind: TeethKind,
  productLine: TeethProductLine,
): string {
  const lineLabel = teethProductLineLabel(productLine) ?? productLine;
  const kindLabel = TEETH_KIND_LABELS[kind].toLowerCase();
  return `Brak zarejestrowanego towaru Subiekta dla zębów ${kindLabel} w linii ${lineLabel}. Uzupełnij parę w Administracja → Produkty zębowe.`;
}

export const TEETH_DUAL_LINE_LIMIT_MESSAGE =
  "Nie można dodać drugiej pozycji - osiągnięto limit pozycji w jednej prośbie.";

export function teethDualSavePreviewMessage(
  anteriorCount: number,
  posteriorCount: number,
): string | null {
  const parts: string[] = [];
  if (anteriorCount > 0) {
    parts.push(`${anteriorCount} przednich`);
  }
  if (posteriorCount > 0) {
    parts.push(`${posteriorCount} bocznych`);
  }
  if (parts.length === 0) return null;
  const positionCount = (anteriorCount > 0 ? 1 : 0) + (posteriorCount > 0 ? 1 : 0);
  return `Po zapisie powstaną ${positionCount} ${polishPluralWord(positionCount, "pozycja", "pozycje", "pozycji")} w prośbie (${parts.join(", ")}).`;
}

export function teethDualCommitToastMessage(
  added: Array<{ kind: TeethKind; product: string; quantity: number }>,
  updated: Array<{ kind: TeethKind; quantity: number }>,
): { title: string; text: string } | null {
  const details: string[] = [];
  for (const item of added) {
    const label = TEETH_DUAL_KIND_LABELS[item.kind].toLowerCase();
    details.push(`Dodano ${label}: ${item.product} · ${item.quantity} ${plKlapka(item.quantity)}`);
  }
  for (const item of updated) {
    const label = TEETH_DUAL_KIND_LABELS[item.kind].toLowerCase();
    details.push(`Zaktualizowano ${label}: ${item.quantity} ${plKlapka(item.quantity)}`);
  }
  if (details.length === 0) return null;

  const title =
    added.length > 0 && updated.length > 0
      ? "Zapisano listę zębów"
      : added.length > 0
        ? "Dodano pozycje zębowe"
        : "Zaktualizowano listę zębów";

  return { title, text: details.join(" ") };
}
