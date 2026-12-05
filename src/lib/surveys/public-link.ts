import { createHash, randomBytes } from "node:crypto";
import { SURVEY_LIMITS } from "@/lib/surveys/types";

/**
 * Ankieta przez link: token w adresie (`/ankieta/<token>`) i klucz przeglądarki w ciasteczku.
 * Token jest osobny od id ankiety, żeby link dało się wyłączyć albo wymienić bez ruszania ankiety.
 * Tylko serwer (node:crypto) — `newSurveyId` z modelu używa Math.random i nie nadaje się na sekret.
 */

export const PUBLIC_SURVEY_PATH_PREFIX = "/ankieta/";

/** 24 losowe bajty → 32 znaki base64url: nie do zgadnięcia, krótkie w wiadomości na Slacku. */
export function newPublicSurveyToken(): string {
  return randomBytes(24).toString("base64url");
}

export function isPublicSurveyToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);
}

export function publicSurveyPath(token: string): string {
  return `${PUBLIC_SURVEY_PATH_PREFIX}${token}`;
}

/** Klucz tej przeglądarki dla tej ankiety (ciasteczko); w bazie tylko jego skrót. */
export function newPublicRespondentKey(): string {
  return randomBytes(32).toString("base64url");
}

export function hashPublicRespondentKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function isPublicRespondentKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** Jedno ciasteczko na ankietę; nazwa z id ankiety (bez myślników — bezpieczne w nazwie ciasteczka). */
export function publicRespondentCookieName(surveyId: string): string {
  return `ontime_ankieta_${surveyId.replace(/[^0-9a-f]/gi, "")}`;
}

/** Imię i nazwisko z formularza: w ankiecie imiennej wymagane, w anonimowej nigdy nie zapisujemy. */
export function normalizePublicRespondentName(
  raw: unknown,
  anonymous: boolean
): { name: string | null; error: string | null } {
  if (anonymous) return { name: null, error: null };
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, SURVEY_LIMITS.respondentName) : "";
  if (name.length < 2) return { name: null, error: "Wpisz imię i nazwisko." };
  return { name, error: null };
}

/** Górna granica odpowiedzi z linku na ankietę — link wyciekł poza firmę i ktoś zasypuje formularz. */
export const PUBLIC_SURVEY_MAX_RESPONSES = 2000;

/** Wysłań (także zmian odpowiedzi) z jednego adresu IP do jednej ankiety w oknie — biuro za jednym NAT-em się zmieści. */
export const PUBLIC_SURVEY_SUBMIT_LIMIT = { perIp: 60, windowMs: 15 * 60 * 1000 } as const;
