"use server";

// @service-role-ok — autoryzacja assert*() niżej; service role z pełnym scope po warstwie aplikacji.

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import {
  assertAdminNotInReadOnlyPanelPreview,
  assertAdminPanelAllowsProcurementBoardMutations,
} from "@/lib/auth/guard-admin-panel-preview";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount } from "@/lib/auth-roles";
import { fetchSurveyRow, SALES_SURVEY_SELECT, type SalesSurveyRow } from "@/lib/data/sales-surveys";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  effectiveSurveyStatus,
  surveyClosesAtFromDeadlineKey,
  validateSurveyAnswers,
  validateSurveyDraft,
  type SurveyDraftIssue,
} from "@/lib/surveys/model";
import type { SurveyDraftInput } from "@/lib/surveys/types";
import { todayDateKeyInWarsaw } from "@/lib/time/warsaw";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";

export type SurveyActionResult =
  | { ok: true; id: string }
  | { ok: false; error: string; issues?: SurveyDraftIssue[]; answerErrors?: Record<string, string> };

function revalidateSurveys(id?: string) {
  revalidatePath("/zakupy/tablica/ankiety");
  revalidatePath("/tablica/ankiety");
  if (id) {
    revalidatePath(`/zakupy/tablica/ankiety/${id}`);
    revalidatePath(`/tablica/ankiety/${id}`);
  }
  revalidatePath("/tablica");
  revalidatePath("/moje");
}

async function assertProcurementAccess(): Promise<string> {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");
  if (!canAccessOperations(user.role, user.assignedWorkspaces)) {
    throw new Error("Ankiety tworzy dział zakupów.");
  }
  await assertAdminPanelAllowsProcurementBoardMutations(user);
  return user.id;
}

async function loadSurveyOrThrow(id: string): Promise<SalesSurveyRow> {
  const survey = await fetchSurveyRow(id);
  if (!survey) throw new Error("Nie znaleziono ankiety. Mogła zostać usunięta.");
  return survey;
}

function fail(e: unknown, fallback: string): SurveyActionResult {
  return { ok: false, error: userFacingErrorText(e, fallback) };
}

async function writeDraft(id: string | null, value: SurveyDraftInput, userId: string, publish: boolean): Promise<string> {
  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const fields = {
    title: value.title,
    intro: value.intro,
    anonymous: value.anonymous,
    questions: value.questions,
    closes_at: surveyClosesAtFromDeadlineKey(value.deadlineKey),
    updated_at: now,
    ...(publish ? { status: "open", published_at: now } : {}),
  };
  if (id) {
    // Warunek status = draft w samym zapisie: dwa okna naraz nie zmienią opublikowanej ankiety.
    const { data, error } = await supabase
      .from("sales_surveys")
      .update(fields)
      .eq("id", id)
      .eq("status", "draft")
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Ta ankieta jest już opublikowana — pytań nie można zmienić. Odśwież stronę.");
    return id;
  }
  const { data, error } = await supabase
    .from("sales_surveys")
    .insert({ ...fields, created_by: userId, status: publish ? "open" : "draft" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

/** Zapis szkicu (nowego albo istniejącego). Wymaga tylko tytułu. */
export async function actionSaveSurveyDraft(id: string | null, input: SurveyDraftInput): Promise<SurveyActionResult> {
  try {
    const userId = await assertProcurementAccess();
    const { value, issues } = validateSurveyDraft(input, { forPublish: false });
    if (issues.length) return { ok: false, error: issues[0]!.message, issues };
    const savedId = await writeDraft(id, value, userId, false);
    revalidateSurveys(savedId);
    return { ok: true, id: savedId };
  } catch (e) {
    return fail(e, "Nie udało się zapisać szkicu.");
  }
}

/** Publikacja: pełna walidacja, potem ankieta trafia do handlowców i pytania są zamrożone. */
export async function actionPublishSurvey(id: string | null, input: SurveyDraftInput): Promise<SurveyActionResult> {
  try {
    const userId = await assertProcurementAccess();
    const { value, issues } = validateSurveyDraft(input, { forPublish: true });
    if (issues.length) {
      return {
        ok: false,
        error: issues.length === 1 ? issues[0]!.message : `Popraw ${issues.length} miejsca zaznaczone na czerwono.`,
        issues,
      };
    }
    const savedId = await writeDraft(id, value, userId, true);
    revalidateSurveys(savedId);
    return { ok: true, id: savedId };
  } catch (e) {
    return fail(e, "Nie udało się opublikować ankiety.");
  }
}

/** Zakończenie przed terminem — od tej chwili wyniki widzą handlowcy. */
export async function actionCloseSurvey(id: string): Promise<SurveyActionResult> {
  try {
    await assertProcurementAccess();
    const survey = await loadSurveyOrThrow(id);
    if (effectiveSurveyStatus(survey) !== "open") throw new Error("Ta ankieta jest już zakończona.");
    const now = new Date().toISOString();
    const { error } = await createAdminClient()
      .from("sales_surveys")
      .update({ status: "closed", closed_at: now, updated_at: now })
      .eq("id", id)
      .eq("status", "open");
    if (error) throw new Error(error.message);
    revalidateSurveys(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e, "Nie udało się zakończyć ankiety.");
  }
}

/**
 * Zmiana terminu trwającej ankiety — także wznowienie takiej, której termin minął
 * (zakończonej ręcznie „Zakończ teraz” nie wznawiamy). Pusty termin = bez terminu.
 */
export async function actionChangeSurveyDeadline(id: string, deadlineKey: string): Promise<SurveyActionResult> {
  try {
    await assertProcurementAccess();
    const survey = await loadSurveyOrThrow(id);
    if (survey.status !== "open") throw new Error("Termin można zmienić tylko w trwającej ankiecie.");
    const key = String(deadlineKey ?? "").trim();
    if (key && !/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error("Wybierz datę z kalendarza.");
    if (key && key < todayDateKeyInWarsaw()) throw new Error("Termin minął. Wybierz dzisiejszą lub późniejszą datę.");
    const { error } = await createAdminClient()
      .from("sales_surveys")
      .update({ closes_at: surveyClosesAtFromDeadlineKey(key), updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "open");
    if (error) throw new Error(error.message);
    revalidateSurveys(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e, "Nie udało się zmienić terminu.");
  }
}

/**
 * Cofnięcie publikacji, dopóki nikt nie odpowiedział — np. żeby poprawić literówkę w pytaniu.
 * Po pierwszej odpowiedzi pytania zostają zamrożone (odpowiedzi wskazują na konkretne pytania i odpowiedzi).
 */
export async function actionUnpublishSurvey(id: string): Promise<SurveyActionResult> {
  try {
    await assertProcurementAccess();
    const survey = await loadSurveyOrThrow(id);
    if (survey.status !== "open") throw new Error("Do szkicu można cofnąć tylko trwającą ankietę.");
    const supabase = createAdminClient();
    const { data: answered, error: countError } = await supabase
      .from("sales_survey_responses")
      .select("id")
      .eq("survey_id", id)
      .limit(1);
    if (countError) throw new Error(countError.message);
    if (answered?.length) throw new Error("Ktoś już odpowiedział — pytań nie można zmienić. Zrób kopię jako szkic.");
    const { error } = await supabase
      .from("sales_surveys")
      .update({ status: "draft", published_at: null, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "open");
    if (error) throw new Error(error.message);
    revalidateSurveys(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e, "Nie udało się cofnąć ankiety do szkicu.");
  }
}

/** Kopia jako nowy szkic — ankieta cykliczna to kopia poprzedniej z nowym terminem. */
export async function actionDuplicateSurvey(id: string): Promise<SurveyActionResult> {
  try {
    const userId = await assertProcurementAccess();
    const survey = await loadSurveyOrThrow(id);
    const { data, error } = await createAdminClient()
      .from("sales_surveys")
      .insert({
        title: `${survey.title} (kopia)`.slice(0, 200),
        intro: survey.intro,
        anonymous: survey.anonymous,
        questions: survey.questions,
        status: "draft",
        created_by: userId,
      })
      .select(SALES_SURVEY_SELECT)
      .single();
    if (error) throw new Error(error.message);
    revalidateSurveys();
    return { ok: true, id: data.id as string };
  } catch (e) {
    return fail(e, "Nie udało się skopiować ankiety.");
  }
}

/** Usunięcie ankiety razem z odpowiedziami (po potwierdzeniu w oknie). */
export async function actionDeleteSurvey(id: string): Promise<SurveyActionResult> {
  try {
    await assertProcurementAccess();
    await loadSurveyOrThrow(id);
    const { error } = await createAdminClient().from("sales_surveys").delete().eq("id", id);
    if (error) throw new Error(error.message);
    revalidateSurveys(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e, "Nie udało się usunąć ankiety.");
  }
}

/** Odpowiedzi handlowca — pierwszy zapis albo zmiana do zamknięcia ankiety. */
export async function actionSubmitSurveyAnswers(
  surveyId: string,
  rawAnswers: Record<string, unknown>
): Promise<SurveyActionResult> {
  try {
    const user = await getSessionUser();
    if (!user?.id) throw new Error("Zaloguj się ponownie.");
    if (!isSalesAccount(user.role)) throw new Error("Na ankiety odpowiadają handlowcy.");
    await assertAdminNotInReadOnlyPanelPreview(user);
    const salesPerson = await resolveSalesPersonForUser(user);
    if (!salesPerson?.id) {
      throw new Error("Twoje konto nie jest przypisane do profilu handlowca. Poproś administratora o przypisanie.");
    }
    const survey = await loadSurveyOrThrow(surveyId);
    if (effectiveSurveyStatus(survey) !== "open") {
      throw new Error("Ankieta jest już zakończona — odpowiedzi nie można wysłać ani zmienić.");
    }
    const { answers, errors } = validateSurveyAnswers(survey.questions, rawAnswers);
    const count = Object.keys(errors).length;
    if (count) {
      return {
        ok: false,
        error: count === 1 ? "Jedno pytanie czeka na odpowiedź." : `Pytania bez poprawnej odpowiedzi: ${count}.`,
        answerErrors: errors,
      };
    }
    const { error } = await createAdminClient()
      .from("sales_survey_responses")
      .upsert(
        {
          survey_id: surveyId,
          sales_person_id: salesPerson.id,
          profile_id: user.id,
          answers,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "survey_id,sales_person_id" }
      );
    if (error) throw new Error(error.message);
    revalidateSurveys(surveyId);
    return { ok: true, id: surveyId };
  } catch (e) {
    return fail(e, "Nie udało się wysłać odpowiedzi.");
  }
}
