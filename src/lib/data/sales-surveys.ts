import { createAdminClient } from "@/lib/supabase/admin";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import {
  summarizeSurveyResults,
  summarizeSurveyResultsWithoutNames,
  type SurveyResponseForResults,
  type SurveyResultsSummary,
} from "@/lib/surveys/results";
import type { SurveyAnswers, SurveyQuestion, SurveyStatus } from "@/lib/surveys/types";

export const SALES_SURVEY_SELECT =
  "id, title, intro, questions, anonymous, status, closes_at, created_by, published_at, closed_at, created_at, updated_at";

export type SalesSurveyRow = {
  id: string;
  title: string;
  intro: string;
  questions: SurveyQuestion[];
  anonymous: boolean;
  status: SurveyStatus;
  closes_at: string | null;
  created_by: string | null;
  published_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SurveyListItem = {
  id: string;
  title: string;
  /** Stan po uwzględnieniu terminu. */
  status: SurveyStatus;
  closesAt: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  updatedAt: string;
  questionCount: number;
  responseCount: number;
  anonymous: boolean;
};

export type SalesSurveyListItem = SurveyListItem & { answeredAt: string | null };

export type SurveyRespondent = { salesPersonId: string; name: string };

function toListItem(row: SalesSurveyRow, responseCount: number, now: Date): SurveyListItem {
  const status = effectiveSurveyStatus(row, now);
  return {
    id: row.id,
    title: row.title,
    status,
    closesAt: row.closes_at,
    publishedAt: row.published_at,
    closedAt: status === "closed" ? surveyEndedAtIso(row) : null,
    updatedAt: row.updated_at,
    questionCount: Array.isArray(row.questions) ? row.questions.length : 0,
    responseCount,
    anonymous: row.anonymous,
  };
}

async function responseCountsBySurvey(surveyIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (surveyIds.length === 0) return counts;
  const { data, error } = await createAdminClient()
    .from("sales_survey_responses")
    .select("survey_id")
    .in("survey_id", surveyIds);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) counts.set(r.survey_id as string, (counts.get(r.survey_id as string) ?? 0) + 1);
  return counts;
}

/**
 * Kto ma odpowiadać: konta handlowców i kierowników z kartą handlowca
 * (przypisaną na profilu albo dopasowaną po e-mailu — jak `resolveSalesPersonForUser`).
 */
export async function fetchSurveyRespondents(): Promise<SurveyRespondent[]> {
  const supabase = createAdminClient();
  const [{ data: profiles, error: pErr }, { data: people, error: sErr }] = await Promise.all([
    supabase.from("profiles").select("id, email, sales_person_id").in("role", ["sales", "sales_manager"]),
    supabase.from("sales_people").select("id, name, email"),
  ]);
  if (pErr) throw new Error(pErr.message);
  if (sErr) throw new Error(sErr.message);
  const byId = new Map((people ?? []).map((p) => [p.id as string, p]));
  const byEmail = new Map((people ?? []).map((p) => [String(p.email ?? "").toLowerCase(), p]));
  const out = new Map<string, SurveyRespondent>();
  for (const profile of profiles ?? []) {
    const person =
      (profile.sales_person_id && byId.get(profile.sales_person_id as string)) ||
      byEmail.get(String(profile.email ?? "").toLowerCase());
    if (person) out.set(person.id as string, { salesPersonId: person.id as string, name: person.name as string });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "pl"));
}

/** Zakupy: wszystkie ankiety (szkice też), od najnowszej zmiany. */
export async function fetchSurveysForProcurement(now = new Date()): Promise<{
  items: SurveyListItem[];
  respondentCount: number;
}> {
  const { data, error } = await createAdminClient()
    .from("sales_surveys")
    .select(SALES_SURVEY_SELECT)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as SalesSurveyRow[];
  const [counts, respondents] = await Promise.all([
    responseCountsBySurvey(rows.map((r) => r.id)),
    fetchSurveyRespondents(),
  ]);
  return {
    items: rows.map((r) => toListItem(r, counts.get(r.id) ?? 0, now)),
    respondentCount: respondents.length,
  };
}

/** Handlowiec: opublikowane ankiety z informacją, czy już odpowiedział. Szkiców nie widzi. */
export async function fetchSurveysForSales(salesPersonId: string, now = new Date()): Promise<SalesSurveyListItem[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("sales_surveys")
    .select(SALES_SURVEY_SELECT)
    .in("status", ["open", "closed"])
    .order("published_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as SalesSurveyRow[];
  if (rows.length === 0) return [];
  const [counts, own] = await Promise.all([
    responseCountsBySurvey(rows.map((r) => r.id)),
    supabase
      .from("sales_survey_responses")
      .select("survey_id, submitted_at, updated_at")
      .eq("sales_person_id", salesPersonId),
  ]);
  if (own.error) throw new Error(own.error.message);
  const answeredAt = new Map((own.data ?? []).map((r) => [r.survey_id as string, (r.updated_at ?? r.submitted_at) as string]));
  return rows.map((r) => ({ ...toListItem(r, counts.get(r.id) ?? 0, now), answeredAt: answeredAt.get(r.id) ?? null }));
}

/** Liczba trwających ankiet bez odpowiedzi handlowca — zakładka „Ankiety” i przypomnienie w Moje. */
export async function countPendingSurveysForSales(salesPersonId: string, now = new Date()): Promise<number> {
  const list = await fetchSurveysForSales(salesPersonId, now);
  return list.filter((s) => s.status === "open" && !s.answeredAt).length;
}

/** Zakupy: trwające ankiety — licznik zakładki „Ankiety” na Tablicy. */
export async function countOpenSurveys(now = new Date()): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("sales_surveys")
    .select("status, closes_at")
    .eq("status", "open");
  if (error) throw new Error(error.message);
  return (data ?? []).filter((r) => effectiveSurveyStatus(r as Pick<SalesSurveyRow, "status" | "closes_at">, now) === "open").length;
}

export async function fetchSurveyRow(id: string): Promise<SalesSurveyRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await createAdminClient()
    .from("sales_surveys")
    .select(SALES_SURVEY_SELECT)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as SalesSurveyRow | null) ?? null;
}

export async function fetchOwnSurveyAnswers(
  surveyId: string,
  salesPersonId: string
): Promise<{ answers: SurveyAnswers; updatedAt: string } | null> {
  const { data, error } = await createAdminClient()
    .from("sales_survey_responses")
    .select("answers, updated_at")
    .eq("survey_id", surveyId)
    .eq("sales_person_id", salesPersonId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { answers: (data.answers ?? {}) as SurveyAnswers, updatedAt: data.updated_at as string } : null;
}

export type SurveyResultsViewer = { kind: "procurement" } | { kind: "sales"; salesPersonId: string };

export type SurveyResultsData = {
  survey: SalesSurveyRow;
  status: SurveyStatus;
  /** Podsumowanie pytań (zawsze). */
  summary: SurveyResultsSummary;
  /** Odpowiedzi osoba po osobie — TYLKO gdy widz zna nazwiska; inaczej pusta lista (wiersz osoby zdradza autora). */
  responses: SurveyResponseForResults[];
  responseCount: number;
  respondentCount: number;
  /** Kto nie odpowiedział — tylko zakupy przy imiennej ankiecie; inaczej null. */
  missing: string[] | null;
  /** Czy widz widzi nazwiska przy odpowiedziach. */
  showsNames: boolean;
};

/**
 * Wyniki ankiety z regułami widoczności w jednym miejscu:
 * - handlowiec dostaje wyniki dopiero po zamknięciu i nigdy nie widzi, kto co odpowiedział;
 * - zakupy widzą wyniki od publikacji, nazwiska tylko w ankiecie imiennej;
 * - bez nazwisk do przeglądarki idzie samo podsumowanie: bez wierszy osób, godzin i z wpisami
 *   każdego pytania posortowanymi osobno (nie da się złożyć odpowiedzi jednej osoby).
 * Zwraca null, gdy widz nie ma prawa do wyników (szkic, handlowiec przed zamknięciem).
 */
export async function fetchSurveyResults(
  id: string,
  viewer: SurveyResultsViewer,
  now = new Date()
): Promise<SurveyResultsData | null> {
  const survey = await fetchSurveyRow(id);
  if (!survey) return null;
  const status = effectiveSurveyStatus(survey, now);
  if (status === "draft") return null;
  if (viewer.kind === "sales" && status !== "closed") return null;

  const showsNames = viewer.kind === "procurement" && !survey.anonymous;
  const [{ data, error }, respondents] = await Promise.all([
    createAdminClient()
      .from("sales_survey_responses")
      .select("id, sales_person_id, answers, submitted_at")
      .eq("survey_id", id)
      .order("submitted_at", { ascending: true }),
    fetchSurveyRespondents(),
  ]);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const nameById = new Map(respondents.map((r) => [r.salesPersonId, r.name]));

  const answered = new Set(rows.map((r) => r.sales_person_id as string));
  const responses: SurveyResponseForResults[] = showsNames
    ? rows.map((r) => ({
        name: nameById.get(r.sales_person_id as string) ?? "Handlowiec spoza listy",
        answers: (r.answers ?? {}) as SurveyAnswers,
        submittedAt: r.submitted_at as string,
      }))
    : [];
  const summary = showsNames
    ? summarizeSurveyResults(survey.questions, responses)
    : summarizeSurveyResultsWithoutNames(
        survey.questions,
        rows.map((r) => (r.answers ?? {}) as SurveyAnswers)
      );
  return {
    survey,
    status,
    summary,
    responses,
    responseCount: rows.length,
    respondentCount: respondents.length,
    missing: showsNames ? respondents.filter((r) => !answered.has(r.salesPersonId)).map((r) => r.name) : null,
    showsNames,
  };
}
