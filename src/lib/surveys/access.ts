/**
 * Kto prowadzi ankietę i do kogo trafia — jedno miejsce dla akcji, stron i liczników.
 * Ankiety tworzą zakupy (zawsze do całego działu) i kierownicy handlowców (zespół albo cały dział).
 */

import { SURVEY_ACCESS, type SurveyAccess } from "@/lib/surveys/types";

export type SurveyAudienceChoice = "all" | "team";

/** Kto zmienia ankietę: zakupy wszystkie, kierownik tylko swoje. */
export type SurveyActor = { profileId: string; kind: "procurement" | "manager" };

export type SurveyAccessRow = {
  created_by: string | null;
  /** null = cały dział handlowy; lista = tylko handlowcy z tych grup. */
  audience_group_ids: string[] | null;
  /** Tylko przez link — nikt w OnTime nie dostaje ankiety na Tablicy. */
  link_only?: boolean;
};

/** Osoba, która może dostać ankietę: konto (jeśli jest) i grupa z karty handlowca. */
export type SurveyAudienceMember = { profileId: string | null; groupId: string | null };

export function canManageSurvey(actor: SurveyActor, row: SurveyAccessRow): boolean {
  if (actor.kind === "procurement") return true;
  return Boolean(row.created_by) && row.created_by === actor.profileId;
}

/** Autor nie odpowiada na własną ankietę; ankieta zespołu trafia tylko do jego grup. */
export function isInSurveyAudience(row: SurveyAccessRow, member: SurveyAudienceMember): boolean {
  if (row.link_only) return false;
  if (row.created_by && member.profileId === row.created_by) return false;
  if (row.audience_group_ids === null) return true;
  return member.groupId !== null && row.audience_group_ids.includes(member.groupId);
}

export function surveyAudienceOf<T extends SurveyAudienceMember>(row: SurveyAccessRow, members: T[]): T[] {
  return members.filter((m) => isInSurveyAudience(row, m));
}

/** Zapis wyboru kierownika: „Mój zespół” = grupy, którymi kieruje w chwili zapisu. */
export function audienceGroupIdsForChoice(choice: SurveyAudienceChoice, managedGroupIds: string[]): string[] | null {
  if (choice === "all") return null;
  const unique = [...new Set(managedGroupIds)];
  if (unique.length === 0) throw new Error("Nie kierujesz żadną grupą — wybierz „Cały dział handlowy”.");
  return unique;
}

/** Wybór z formularza; nieznana wartość = tylko w OnTime (link nigdy nie włącza się przypadkiem). */
export function surveyAccessFrom(input: unknown): SurveyAccess {
  return SURVEY_ACCESS.includes(input as SurveyAccess) ? (input as SurveyAccess) : "app";
}

export function surveyAccessOf(row: { public_token: string | null; link_only: boolean }): SurveyAccess {
  if (row.link_only) return "link";
  return row.public_token ? "app_link" : "app";
}

export function audienceChoiceOf(row: Pick<SurveyAccessRow, "audience_group_ids">): SurveyAudienceChoice {
  return row.audience_group_ids === null ? "all" : "team";
}
