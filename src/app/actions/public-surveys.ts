"use server";

// @service-role-ok — publiczna akcja bez sesji: dostęp wyłącznie przez token linku (32 losowe znaki),
// tylko trwająca ankieta z włączonym linkiem, zapis tylko odpowiedzi tej przeglądarki (klucz z ciasteczka httpOnly).

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { authRateLimitBucket, consumeAuthRateLimit } from "@/lib/auth/auth-rate-limit";
import { fetchSurveyByPublicToken, savePublicSurveyResponse } from "@/lib/data/sales-surveys";
import { effectiveSurveyStatus, validateSurveyAnswers } from "@/lib/surveys/model";
import {
  hashPublicRespondentKey,
  isPublicRespondentKey,
  newPublicRespondentKey,
  normalizePublicRespondentName,
  PUBLIC_SURVEY_MAX_RESPONSES,
  PUBLIC_SURVEY_PATH_PREFIX,
  PUBLIC_SURVEY_SUBMIT_LIMIT,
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

/** Adres klienta do limitu wysłań (za reverse proxy — pierwszy z X-Forwarded-For). */
async function clientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || h.get("x-real-ip")?.trim() || "unknown").slice(0, 64);
}

/**
 * Odpowiedź osoby z linku: pierwszy zapis albo zmiana z tej samej przeglądarki, do zakończenia ankiety.
 * `honeypot` — ukryte pole, które wypełnia tylko automat: udajemy sukces i nic nie zapisujemy.
 */
export async function actionSubmitPublicSurveyAnswers(
  token: string,
  rawAnswers: Record<string, unknown>,
  rawName: unknown,
  honeypot?: unknown
): Promise<PublicSurveyActionResult> {
  try {
    const link = await requirePublicSurveyLink(token);
    if ("error" in link) return { ok: false, error: link.error };
    const { survey } = link;
    if (typeof honeypot === "string" && honeypot.trim()) return { ok: true };

    // Link krąży poza OnTime: limit wysłań (także zmian) z jednego adresu do jednej ankiety.
    const rate = await consumeAuthRateLimit({
      bucketKey: authRateLimitBucket("survey-link", `${survey.id}:${await clientIp()}`),
      maxEvents: PUBLIC_SURVEY_SUBMIT_LIMIT.perIp,
      windowMs: PUBLIC_SURVEY_SUBMIT_LIMIT.windowMs,
    });
    if (!rate.ok) {
      return {
        ok: false,
        error: rate.unavailable
          ? "Chwilowo nie można przyjąć odpowiedzi. Spróbuj za minutę."
          : "Z tego komputera wysłano już dużo odpowiedzi. Spróbuj ponownie za kilkanaście minut.",
      };
    }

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

    // Ankieta trwa, link ten sam, limit odpowiedzi — sprawdza sam zapis (bez wyścigu z „Zakończ” i „Nowy link”).
    const saved = await savePublicSurveyResponse({
      surveyId: survey.id,
      token: survey.public_token ?? "",
      publishedAt: survey.published_at,
      respondentKeyHash: keyHash,
      respondentName: name,
      answers,
      maxResponses: PUBLIC_SURVEY_MAX_RESPONSES,
    });
    if (saved === "full") {
      return { ok: false, error: "Ankieta przyjęła już najwięcej odpowiedzi z linku. Daj znać autorowi ankiety." };
    }
    if (saved === "closed") {
      return { ok: false, error: "Ankieta właśnie się zakończyła albo link został zmieniony — odpowiedzi nie zapisano." };
    }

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
