import { createAdminClient } from "@/lib/supabase/admin";
import { audienceChoiceOf, isInSurveyAudience, surveyAudienceOf, type SurveyAudienceChoice } from "@/lib/surveys/access";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import {
  summarizeSurveyResults,
  summarizeSurveyResultsWithoutNames,
  type SurveyResponseForResults,
  type SurveyResultsSummary,
} from "@/lib/surveys/results";
import type { SurveyAnswers, SurveyQuestion, SurveyStatus } from "@/lib/surveys/types";

export const SALES_SURVEY_SELECT =
  "id, title, intro, questions, anonymous, status, closes_at, created_by, audience_group_ids, published_at, closed_at, created_at, updated_at";

export type SalesSurveyRow = {
  id: string;
  title: string;
  intro: string;
  questions: SurveyQuestion[];
  anonymous: boolean;
  status: SurveyStatus;
  closes_at: string | null;
  created_by: string | null;
  /** null = cały dział handlowy; lista = tylko handlowcy z tych grup (ankieta zespołu kierownika). */
  audience_group_ids: string[] | null;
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
  /** Ilu handlowców ma odpowiedzieć na tę ankietę (zespół albo cały dział, bez autora). */
  respondentCount: number;
  anonymous: boolean;
  /** Imię kierownika-autora; null = dział zakupów. */
  authorName: string | null;
  audience: SurveyAudienceChoice;
};

export type SalesSurveyListItem = SurveyListItem & { answeredAt: string | null };

export type SurveyRespondent = {
  salesPersonId: string;
  name: string;
  /** Konto handlowca (autor ankiety nie odpowiada na własną). */
  profileId: string | null;
  groupId: string | null;
};

/** Odbiorcy i imiona kierowników — do liczenia odbiorców każdej ankiety i podpisu „od kogo”. */
export type SurveyPeople = {
  respondents: SurveyRespondent[];
  /** profil kierownika → imię z karty handlowca (albo e-mail, gdy karty brak). */
  managerNames: Map<string, string>;
};

/** Podpis autora: imię kierownika albo null (dział zakupów). */
export function surveyAuthorName(row: Pick<SalesSurveyRow, "created_by">, people: SurveyPeople): string | null {
  return (row.created_by && people.managerNames.get(row.created_by)) || null;
}

function toListItem(row: SalesSurveyRow, responseCount: number, now: Date, people: SurveyPeople): SurveyListItem {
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
    respondentCount: surveyAudienceOf(row, people.respondents).length,
    anonymous: row.anonymous,
    authorName: surveyAuthorName(row, people),
    audience: audienceChoiceOf(row),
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
 * Kto może odpowiadać: konta handlowców i kierowników z kartą handlowca
 * (przypisaną na profilu albo dopasowaną po e-mailu — jak `resolveSalesPersonForUser`).
 * Do konkretnej ankiety zawęża `surveyAudienceOf` (zespół, bez autora).
 */
export async function fetchSurveyPeople(): Promise<SurveyPeople> {
  const supabase = createAdminClient();
  const [{ data: profiles, error: pErr }, { data: people, error: sErr }] = await Promise.all([
    supabase.from("profiles").select("id, email, role, sales_person_id").in("role", ["sales", "sales_manager"]),
    supabase.from("sales_people").select("id, name, email, group_id"),
  ]);
  if (pErr) throw new Error(pErr.message);
  if (sErr) throw new Error(sErr.message);
  const byId = new Map((people ?? []).map((p) => [p.id as string, p]));
  const byEmail = new Map((people ?? []).map((p) => [String(p.email ?? "").toLowerCase(), p]));
  const out = new Map<string, SurveyRespondent>();
  const managerNames = new Map<string, string>();
  for (const profile of profiles ?? []) {
    const person =
      (profile.sales_person_id && byId.get(profile.sales_person_id as string)) ||
      byEmail.get(String(profile.email ?? "").toLowerCase());
    if (profile.role === "sales_manager") {
      managerNames.set(profile.id as string, (person?.name as string | undefined) || String(profile.email ?? "") || "Kierownik");
    }
    if (person && !out.has(person.id as string)) {
      out.set(person.id as string, {
        salesPersonId: person.id as string,
        name: person.name as string,
        profileId: profile.id as string,
        groupId: (person.group_id as string | null) ?? null,
      });
    }
  }
  return { respondents: [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "pl")), managerNames };
}

/**
 * Edytor: ilu handlowców dostanie ankietę (cały dział / zespół) i kto jest autorem.
 * `managedGroupIds` — grupy kierownika, gdy sam wybiera odbiorców; bez nich zespół = zapisani odbiorcy szkicu.
 */
export async function fetchSurveyEditorContext(
  row: Pick<SalesSurveyRow, "created_by" | "audience_group_ids">,
  managedGroupIds: string[] | null
): Promise<{ respondentCounts: { all: number; team: number | null }; authorName: string | null }> {
  const people = await fetchSurveyPeople();
  const count = (groups: string[] | null) =>
    surveyAudienceOf({ created_by: row.created_by, audience_group_ids: groups }, people.respondents).length;
  const teamGroups = managedGroupIds ? (managedGroupIds.length ? managedGroupIds : null) : row.audience_group_ids;
  return {
    respondentCounts: { all: count(null), team: teamGroups ? count(teamGroups) : null },
    authorName: surveyAuthorName(row, people),
  };
}

/** Grupa z karty handlowca — do sprawdzenia, czy ankieta zespołu go dotyczy. */
async function fetchSalesPersonGroupId(salesPersonId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("sales_people")
    .select("group_id")
    .eq("id", salesPersonId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.group_id as string | null | undefined) ?? null;
}

/** Handlowiec oglądający ankietę: karta (odpowiedzi) i konto (autor nie odpowiada na swoją). */
export type SurveySalesViewer = { salesPersonId: string; profileId: string };

/** Czy ankieta trafia do tego handlowca (ankieta zespołu — tylko do grup kierownika). */
export async function isSurveyForSalesViewer(row: SalesSurveyRow, viewer: SurveySalesViewer): Promise<boolean> {
  if (row.audience_group_ids === null) return isInSurveyAudience(row, { profileId: viewer.profileId, groupId: null });
  return isInSurveyAudience(row, { profileId: viewer.profileId, groupId: await fetchSalesPersonGroupId(viewer.salesPersonId) });
}

async function listRows(filter?: { createdBy: string }): Promise<SalesSurveyRow[]> {
  let query = createAdminClient().from("sales_surveys").select(SALES_SURVEY_SELECT);
  if (filter) query = query.eq("created_by", filter.createdBy);
  const { data, error } = await query.order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as SalesSurveyRow[];
}

async function toListItems(rows: SalesSurveyRow[], now: Date): Promise<SurveyListItem[]> {
  const [counts, people] = await Promise.all([responseCountsBySurvey(rows.map((r) => r.id)), fetchSurveyPeople()]);
  return rows.map((r) => toListItem(r, counts.get(r.id) ?? 0, now, people));
}

/** Zakupy: wszystkie ankiety (szkice też, także kierowników), od najnowszej zmiany. */
export async function fetchSurveysForProcurement(now = new Date()): Promise<SurveyListItem[]> {
  return toListItems(await listRows(), now);
}

/** Kierownik: tylko ankiety, które sam utworzył (szkice też). */
export async function fetchSurveysForManager(profileId: string, now = new Date()): Promise<SurveyListItem[]> {
  return toListItems(await listRows({ createdBy: profileId }), now);
}

/**
 * Handlowiec: opublikowane ankiety, które do niego trafiają (dział albo jego zespół; bez własnych
 * ankiet kierownika), z informacją, czy już odpowiedział. Szkiców nie widzi.
 */
export async function fetchSurveysForSales(viewer: SurveySalesViewer, now = new Date()): Promise<SalesSurveyListItem[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("sales_surveys")
    .select(SALES_SURVEY_SELECT)
    .in("status", ["open", "closed"])
    .order("published_at", { ascending: false });
  if (error) throw new Error(error.message);
  const groupId = await fetchSalesPersonGroupId(viewer.salesPersonId);
  const rows = ((data ?? []) as SalesSurveyRow[]).filter((r) =>
    isInSurveyAudience(r, { profileId: viewer.profileId, groupId })
  );
  if (rows.length === 0) return [];
  const [counts, own, people] = await Promise.all([
    responseCountsBySurvey(rows.map((r) => r.id)),
    supabase
      .from("sales_survey_responses")
      .select("survey_id, submitted_at, updated_at")
      .eq("sales_person_id", viewer.salesPersonId),
    fetchSurveyPeople(),
  ]);
  if (own.error) throw new Error(own.error.message);
  const answeredAt = new Map((own.data ?? []).map((r) => [r.survey_id as string, (r.updated_at ?? r.submitted_at) as string]));
  return rows.map((r) => ({ ...toListItem(r, counts.get(r.id) ?? 0, now, people), answeredAt: answeredAt.get(r.id) ?? null }));
}

/** Liczba trwających ankiet bez odpowiedzi handlowca — zakładka „Ankiety” i przypomnienie w Moje. */
export async function countPendingSurveysForSales(viewer: SurveySalesViewer, now = new Date()): Promise<number> {
  const list = await fetchSurveysForSales(viewer, now);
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

/**
 * owner = ktoś, kto prowadzi ankietę (zakupy albo kierownik-autor; uprawnienie sprawdza strona przez `canManageSurvey`):
 * wyniki na bieżąco, nazwiska w ankiecie imiennej. sales = odbiorca ankiety.
 */
export type SurveyResultsViewer = { kind: "owner" } | ({ kind: "sales" } & SurveySalesViewer);

export type SurveyResultsData = {
  survey: SalesSurveyRow;
  status: SurveyStatus;
  /** Podsumowanie pytań (zawsze). */
  summary: SurveyResultsSummary;
  /** Odpowiedzi osoba po osobie — TYLKO gdy widz zna nazwiska; inaczej pusta lista (wiersz osoby zdradza autora). */
  responses: SurveyResponseForResults[];
  responseCount: number;
  respondentCount: number;
  /** Kto nie odpowiedział — tylko prowadzący przy imiennej ankiecie; inaczej null. */
  missing: string[] | null;
  /** Czy widz widzi nazwiska przy odpowiedziach. */
  showsNames: boolean;
  /** Imię kierownika-autora; null = dział zakupów. */
  authorName: string | null;
};

/**
 * Wyniki ankiety z regułami widoczności w jednym miejscu:
 * - handlowiec dostaje wyniki dopiero po zamknięciu, tylko ankiety, która do niego trafiła,
 *   i nigdy nie widzi, kto co odpowiedział;
 * - prowadzący (zakupy, kierownik-autor) widzą wyniki od publikacji, nazwiska tylko w ankiecie imiennej;
 * - bez nazwisk do przeglądarki idzie samo podsumowanie: bez wierszy osób, godzin i z wpisami
 *   każdego pytania posortowanymi osobno (nie da się złożyć odpowiedzi jednej osoby).
 * Zwraca null, gdy widz nie ma prawa do wyników (szkic, handlowiec przed zamknięciem albo spoza odbiorców).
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
  if (viewer.kind === "sales" && !(await isSurveyForSalesViewer(survey, viewer))) return null;

  const showsNames = viewer.kind === "owner" && !survey.anonymous;
  const [{ data, error }, people] = await Promise.all([
    createAdminClient()
      .from("sales_survey_responses")
      .select("id, sales_person_id, answers, submitted_at")
      .eq("survey_id", id)
      .order("submitted_at", { ascending: true }),
    fetchSurveyPeople(),
  ]);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const respondents = surveyAudienceOf(survey, people.respondents);
  const nameById = new Map(people.respondents.map((r) => [r.salesPersonId, r.name]));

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
    authorName: surveyAuthorName(survey, people),
  };
}
