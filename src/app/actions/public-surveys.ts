"use server";

// @service-role-ok — publiczna akcja bez sesji: dostęp wyłącznie przez token linku (32 losowe znaki),
// tylko trwająca ankieta z włączonym linkiem, zapis tylko odpowiedzi tej przeglądarki (klucz z ciasteczka httpOnly).

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  countPublicSurveyResponses,
  fetchPublicSurveyAnswers,
  fetchSurveyByPublicToken,
} from "@/lib/data/sales-surveys";
import { createAdminClient } from "@/lib/supabase/admin";
import { effectiveSurveyStatus, validateSurveyAnswers } from "@/lib/surveys/model";
import {
  hashPublicRespondentKey,
  isPublicRespondentKey,
  newPublicRespondentKey,
  normalizePublicRespondentName,
  PUBLIC_SURVEY_MAX_RESPONSES,
  PUBLIC_SURVEY_PATH_PREFIX,
  publicRespondentCookieName,
} from "@/lib/surveys/public-link";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";

export type PublicSurveyActionResult =
  | { ok: true }
  | { ok: false; error: string; answerErrors?: Record<string, string>; nameError?: string };

/** Ciasteczko ankiety żyje rok — wystarczy na każdą ankietę; Secure tylko na produkcyjnym HTTPS (jak sesja). */
function respondentCookieOptions() {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() ?? "";
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: PUBLIC_SURVEY_PATH_PREFIX.replace(/\/$/, ""),
    secure: process.env.NODE_ENV === "production" && appUrl.startsWith("https://"),
    maxAge: 365 * 24 * 60 * 60,
  };
}

/**
 * Strażnik linku zamiast sesji: ankieta znaleziona po tokenie, opublikowana i trwająca.
 * Zwraca ankietę albo komunikat dla osoby z linku (nazwa na liście reguły CodeQL server-action-missing-auth).
 */
async function requirePublicSurveyLink(
  token: unknown
): Promise<{ survey: NonNullable<Awaited<ReturnType<typeof fetchSurveyByPublicToken>>> } | { error: string }> {
  const survey = await fetchSurveyByPublicToken(String(token ?? ""));
  if (!survey || survey.status === "draft") return { error: "Ten link już nie działa. Poproś autora ankiety o nowy." };
  if (effectiveSurveyStatus(survey) !== "open") {
    return { error: "Ankieta jest już zakończona — odpowiedzi nie można wysłać ani zmienić." };
  }
  return { survey };
}

/** Odpowiedź osoby z linku: pierwszy zapis albo zmiana z tej samej przeglądarki, do zakończenia ankiety. */
export async function actionSubmitPublicSurveyAnswers(
  token: string,
  rawAnswers: Record<string, unknown>,
  rawName: unknown
): Promise<PublicSurveyActionResult> {
  try {
    const link = await requirePublicSurveyLink(token);
    if ("error" in link) return { ok: false, error: link.error };
    const { survey } = link;

    const { name, error: nameError } = normalizePublicRespondentName(rawName, survey.anonymous);
    const { answers, errors } = validateSurveyAnswers(survey.questions, rawAnswers);
    const count = Object.keys(errors).length;
    if (nameError || count) {
      return {
        ok: false,
        error: nameError && !count ? nameError : count === 1 ? "Jedno pytanie czeka na odpowiedź." : `Pytania bez poprawnej odpowiedzi: ${count}.`,
        answerErrors: errors,
        ...(nameError ? { nameError } : {}),
      };
    }

    const jar = await cookies();
    const cookieName = publicRespondentCookieName(survey.id);
    const stored = jar.get(cookieName)?.value;
    const key = isPublicRespondentKey(stored) ? stored : newPublicRespondentKey();
    const keyHash = hashPublicRespondentKey(key);

    const existing = await fetchPublicSurveyAnswers(survey.id, keyHash);
    if (!existing && (await countPublicSurveyResponses(survey.id, PUBLIC_SURVEY_MAX_RESPONSES)) >= PUBLIC_SURVEY_MAX_RESPONSES) {
      return { ok: false, error: "Ankieta przyjęła już najwięcej odpowiedzi z linku. Daj znać autorowi ankiety." };
    }

    const now = new Date().toISOString();
    const { error } = await createAdminClient()
      .from("sales_survey_responses")
      .upsert(
        {
          survey_id: survey.id,
          sales_person_id: null,
          profile_id: null,
          public_respondent_key: keyHash,
          respondent_name: name,
          answers,
          updated_at: now,
        },
        { onConflict: "survey_id,public_respondent_key" }
      );
    if (error) throw new Error(error.message);

    jar.set(cookieName, key, respondentCookieOptions());
    revalidatePath("/zakupy/tablica/ankiety");
    revalidatePath("/tablica/ankiety");
    revalidatePath(`/zakupy/tablica/ankiety/${survey.id}`);
    revalidatePath(`/tablica/ankiety/${survey.id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userFacingErrorText(e, "Nie udało się wysłać odpowiedzi. Spróbuj jeszcze raz.") };
  }
}
