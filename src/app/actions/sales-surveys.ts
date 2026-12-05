"use server";

// @service-role-ok — autoryzacja assert*() niżej; service role z pełnym scope po warstwie aplikacji.

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import {
  assertAdminNotInReadOnlyPanelPreview,
  assertAdminPanelAllowsProcurementBoardMutations,
} from "@/lib/auth/guard-admin-panel-preview";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount, isSalesManager } from "@/lib/auth-roles";
import { getManagedGroupIdsForUser } from "@/lib/data/sales-group-access";
import { fetchSurveyRow, isSurveyForSalesViewer, SALES_SURVEY_SELECT, type SalesSurveyRow } from "@/lib/data/sales-surveys";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  audienceGroupIdsForChoice,
  canManageSurvey,
  surveyAccessFrom,
  type SurveyActor,
  type SurveyAudienceChoice,
} from "@/lib/surveys/access";
import { newPublicSurveyToken } from "@/lib/surveys/public-link";
import {
  effectiveSurveyStatus,
  surveyClosesAtFromDeadlineKey,
  validateSurveyAnswers,
  validateSurveyDraft,
  type SurveyDraftIssue,
} from "@/lib/surveys/model";
import type { SurveyAccess, SurveyDraftInput } from "@/lib/surveys/types";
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
  revalidatePath("/ankieta/[token]", "page");
}

/** Link zostaje ten sam przy kolejnych zapisach; nowy token dopiero po wyłączeniu i ponownym włączeniu. */
function linkFields(access: SurveyAccess, currentToken: string | null): { public_token: string | null; link_only: boolean } {
  const withLink = access !== "app";
  return { public_token: withLink ? (currentToken ?? newPublicSurveyToken()) : null, link_only: access === "link" };
}

/** `isManager` — kierownik handlowców (także z obszarem dostaw): we własnych ankietach wybiera odbiorców. */
type Actor = SurveyActor & { managedGroupIds: string[]; isManager: boolean };

/**
 * Ankiety prowadzą zakupy (wszystkie) i kierownicy handlowców (tylko swoje — `loadManagedSurvey`).
 * Sesję pobiera każda akcja sama (`getSessionUser()` w jej ciele) — widać ją w akcji i w regule CodeQL.
 */
async function getSurveyActor(user: Awaited<ReturnType<typeof getSessionUser>>): Promise<Actor> {
  if (!user?.id) throw new Error("Zaloguj się ponownie.");
  const isManager = isSalesManager(user.role);
  const managedGroupIds = isManager ? ((await getManagedGroupIdsForUser(user)) ?? []) : [];
  if (canAccessOperations(user.role, user.assignedWorkspaces)) {
    await assertAdminPanelAllowsProcurementBoardMutations(user);
    return { profileId: user.id, kind: "procurement", managedGroupIds, isManager };
  }
  if (isManager) {
    await assertAdminNotInReadOnlyPanelPreview(user);
    return { profileId: user.id, kind: "manager", managedGroupIds, isManager };
  }
  throw new Error("Ankiety tworzą dział zakupów i kierownicy handlowców.");
}

async function loadSurveyOrThrow(id: string): Promise<SalesSurveyRow> {
  const survey = await fetchSurveyRow(id);
  if (!survey) throw new Error("Nie znaleziono ankiety. Mogła zostać usunięta.");
  return survey;
}

async function loadManagedSurvey(actor: Actor, id: string): Promise<SalesSurveyRow> {
  const survey = await loadSurveyOrThrow(id);
  if (!canManageSurvey(actor, survey)) throw new Error("Tę ankietę prowadzi jej autor albo dział zakupów.");
  return survey;
}

/** Zapis tylko w ankietach, które aktor prowadzi — kierownik dodatkowo warunkiem w samym zapytaniu. */
function scopeToActor<Q extends { eq: (column: string, value: string) => Q }>(query: Q, actor: Actor): Q {
  return actor.kind === "manager" ? query.eq("created_by", actor.profileId) : query;
}

/** Wybór odbiorców z formularza — z przeglądarki przychodzi tylko „team” / „all”, grupy liczy serwer. */
function audienceChoiceFrom(input: unknown): SurveyAudienceChoice {
  return input === "team" ? "team" : "all";
}

function fail(e: unknown, fallback: string): SurveyActionResult {
  return { ok: false, error: userFacingErrorText(e, fallback) };
}

async function writeDraft(
  id: string | null,
  value: SurveyDraftInput,
  audience: SurveyAudienceChoice,
  access: SurveyAccess,
  actor: Actor,
  publish: boolean
): Promise<string> {
  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const existing = id ? await loadManagedSurvey(actor, id) : null;
  // Odbiorców ustawia tylko kierownik we własnej ankiecie; zakupy poprawiające jego szkic ich nie zmieniają.
  const setsAudience = actor.isManager && (existing === null || existing.created_by === actor.profileId);
  const fields = {
    ...linkFields(access, existing?.public_token ?? null),
    title: value.title,
    intro: value.intro,
    anonymous: value.anonymous,
    questions: value.questions,
    closes_at: surveyClosesAtFromDeadlineKey(value.deadlineKey),
    updated_at: now,
    ...(setsAudience ? { audience_group_ids: audienceGroupIdsForChoice(audience, actor.managedGroupIds) } : {}),
    ...(publish ? { status: "open", published_at: now } : {}),
  };
  if (id) {
    // Warunek status = draft w samym zapisie: dwa okna naraz nie zmienią opublikowanej ankiety.
    const { data, error } = await scopeToActor(
      supabase.from("sales_surveys").update(fields).eq("id", id).eq("status", "draft"),
      actor
    ).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Ta ankieta jest już opublikowana — pytań nie można zmienić. Odśwież stronę.");
    return id;
  }
  const { data, error } = await supabase
    .from("sales_surveys")
    .insert({ ...fields, created_by: actor.profileId, status: publish ? "open" : "draft" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

/** Zapis szkicu (nowego albo istniejącego). Wymaga tylko tytułu. */
export async function actionSaveSurveyDraft(id: string | null, input: SurveyDraftInput): Promise<SurveyActionResult> {
  try {
    const actor = await getSurveyActor(await getSessionUser());
    const { value, issues } = validateSurveyDraft(input, { forPublish: false });
    if (issues.length) return { ok: false, error: issues[0]!.message, issues };
    const savedId = await writeDraft(id, value, audienceChoiceFrom(input?.audience), surveyAccessFrom(input?.access), actor, false);
    revalidateSurveys(savedId);
    return { ok: true, id: savedId };
  } catch (e) {
    return fail(e, "Nie udało się zapisać szkicu.");
  }
}

/** Publikacja: pełna walidacja, potem ankieta trafia do handlowców i pytania są zamrożone. */
export async function actionPublishSurvey(id: string | null, input: SurveyDraftInput): Promise<SurveyActionResult> {
  try {
    const actor = await getSurveyActor(await getSessionUser());
    const { value, issues } = validateSurveyDraft(input, { forPublish: true });
    if (issues.length) {
      return {
        ok: false,
        error: issues.length === 1 ? issues[0]!.message : `Popraw ${issues.length} miejsca zaznaczone na czerwono.`,
        issues,
      };
    }
    const savedId = await writeDraft(id, value, audienceChoiceFrom(input?.audience), surveyAccessFrom(input?.access), actor, true);
    revalidateSurveys(savedId);
    return { ok: true, id: savedId };
  } catch (e) {
    return fail(e, "Nie udało się opublikować ankiety.");
  }
}

/** Zakończenie przed terminem — od tej chwili wyniki widzą handlowcy. */
export async function actionCloseSurvey(id: string): Promise<SurveyActionResult> {
  try {
    const actor = await getSurveyActor(await getSessionUser());
    const survey = await loadManagedSurvey(actor, id);
    if (effectiveSurveyStatus(survey) !== "open") throw new Error("Ta ankieta jest już zakończona.");
    const now = new Date().toISOString();
    const { error } = await scopeToActor(
      createAdminClient()
        .from("sales_surveys")
        .update({ status: "closed", closed_at: now, updated_at: now })
        .eq("id", id)
        .eq("status", "open"),
      actor
    );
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
    const actor = await getSurveyActor(await getSessionUser());
    const survey = await loadManagedSurvey(actor, id);
    if (survey.status !== "open") throw new Error("Termin można zmienić tylko w trwającej ankiecie.");
    const key = String(deadlineKey ?? "").trim();
    if (key && !/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error("Wybierz datę z kalendarza.");
    if (key && key < todayDateKeyInWarsaw()) throw new Error("Termin minął. Wybierz dzisiejszą lub późniejszą datę.");
    const { error } = await scopeToActor(
      createAdminClient()
        .from("sales_surveys")
        .update({ closes_at: surveyClosesAtFromDeadlineKey(key), updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "open"),
      actor
    );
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
    const actor = await getSurveyActor(await getSessionUser());
    const survey = await loadManagedSurvey(actor, id);
    if (survey.status !== "open") throw new Error("Do szkicu można cofnąć tylko trwającą ankietę.");
    const supabase = createAdminClient();
    const { data: answered, error: countError } = await supabase
      .from("sales_survey_responses")
      .select("id")
      .eq("survey_id", id)
      .limit(1);
    if (countError) throw new Error(countError.message);
    if (answered?.length) throw new Error("Ktoś już odpowiedział — pytań nie można zmienić. Zrób kopię jako szkic.");
    const { error } = await scopeToActor(
      supabase
        .from("sales_surveys")
        .update({ status: "draft", published_at: null, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "open"),
      actor
    );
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
    const actor = await getSurveyActor(await getSessionUser());
    const survey = await loadManagedSurvey(actor, id);
    const { data, error } = await createAdminClient()
      .from("sales_surveys")
      .insert({
        title: `${survey.title} (kopia)`.slice(0, 200),
        intro: survey.intro,
        anonymous: survey.anonymous,
        questions: survey.questions,
        status: "draft",
        created_by: actor.profileId,
        // Kopia zakupów idzie do całego działu; kierownik kopiuje swoją ankietę z tymi samymi odbiorcami.
        audience_group_ids: actor.isManager && survey.created_by === actor.profileId ? survey.audience_group_ids : null,
        // Kopia z linkiem dostaje własny link — stary nadal prowadzi do starej ankiety.
        link_only: survey.link_only,
        public_token: survey.public_token || survey.link_only ? newPublicSurveyToken() : null,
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

/**
 * Link do trwającej albo zakończonej ankiety: włączenie daje nowy link (stary przestaje działać),
 * wyłączenie zamyka drogę osobom bez konta. Odpowiedzi z linku zostają w wynikach.
 */
export async function actionSetSurveyLink(id: string, enabled: boolean): Promise<SurveyActionResult> {
  try {
    const actor = await getSurveyActor(await getSessionUser());
    const survey = await loadManagedSurvey(actor, id);
    if (survey.status === "draft") throw new Error("W szkicu link ustawiasz w polu „Kto odpowiada”.");
    if (!enabled && survey.link_only) {
      throw new Error("Ta ankieta jest tylko przez link — zamiast wyłączać link, zakończ ją.");
    }
    const { error } = await scopeToActor(
      createAdminClient()
        .from("sales_surveys")
        .update({ public_token: enabled ? newPublicSurveyToken() : null, updated_at: new Date().toISOString() })
        .eq("id", id),
      actor
    );
    if (error) throw new Error(error.message);
    revalidateSurveys(id);
    return { ok: true, id };
  } catch (e) {
    return fail(e, enabled ? "Nie udało się utworzyć linku." : "Nie udało się wyłączyć linku.");
  }
}

/** Usunięcie ankiety razem z odpowiedziami (po potwierdzeniu w oknie). */
export async function actionDeleteSurvey(id: string): Promise<SurveyActionResult> {
  try {
    const actor = await getSurveyActor(await getSessionUser());
    await loadManagedSurvey(actor, id);
    const { error } = await scopeToActor(createAdminClient().from("sales_surveys").delete().eq("id", id), actor);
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
    if (survey.status === "draft" || !(await isSurveyForSalesViewer(survey, { salesPersonId: salesPerson.id, profileId: user.id }))) {
      throw new Error("Nie znaleziono ankiety. Mogła zostać usunięta.");
    }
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
