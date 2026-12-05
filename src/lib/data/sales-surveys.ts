import { query } from "@/lib/db/pool";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  audienceChoiceOf,
  isInSurveyAudience,
  surveyAccessOf,
  surveyAudienceOf,
  type SurveyAudienceChoice,
} from "@/lib/surveys/access";
import { isPublicSurveyToken } from "@/lib/surveys/public-link";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import {
  summarizeSurveyResults,
  summarizeSurveyResultsWithoutNames,
  type SurveyResponseForResults,
  type SurveyResultsSummary,
} from "@/lib/surveys/results";
import type { SurveyAccess, SurveyAnswers, SurveyQuestion, SurveyStatus } from "@/lib/surveys/types";

const SALES_SURVEY_BASE_SELECT =
  "id, title, intro, questions, anonymous, status, closes_at, created_by, audience_group_ids, published_at, closed_at, created_at, updated_at";

// ——— Migracje linku (221: link, 222: wyniki dla osób z linku) ———
// Nocny deploy nie uruchamia migracji. Do ich wgrania ankiety działają jak dawniej (bez linku), zamiast
// wywracać całą Tablicę błędem „column does not exist”. Wynik sprawdzenia pamiętamy; brak — sprawdzamy co minutę.

export type SurveyLinkSchema = { link: boolean; results: boolean };

let linkSchema: SurveyLinkSchema | null = null;
let linkSchemaCheckedAt = 0;
const LINK_SCHEMA_RECHECK_MS = 60_000;

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(error.message ?? "");
}

export async function surveyLinkSchema(): Promise<SurveyLinkSchema> {
  if (linkSchema?.link && linkSchema.results) return linkSchema;
  if (linkSchema && Date.now() - linkSchemaCheckedAt < LINK_SCHEMA_RECHECK_MS) return linkSchema;
  const supabase = createAdminClient();
  const [link, responses, results] = await Promise.all([
    supabase.from("sales_surveys").select("public_token, link_only").limit(0),
    supabase.from("sales_survey_responses").select("public_respondent_key, respondent_name").limit(0),
    supabase.from("sales_surveys").select("link_results").limit(0),
  ]);
  for (const r of [link, responses, results]) {
    if (r.error && !isMissingColumnError(r.error)) throw new Error(r.error.message);
  }
  const hasLink = !link.error && !responses.error;
  linkSchema = { link: hasLink, results: hasLink && !results.error };
  linkSchemaCheckedAt = Date.now();
  return linkSchema;
}

export const SURVEY_LINK_MIGRATION_MESSAGE =
  "Ankiety przez link wymagają migracji 221 i 222. Poproś administratora o ich uruchomienie w panelu migracji.";

/** Kolumny ankiety — z linkiem i wynikami dla osób z linku, o ile migracje są wgrane. */
export async function salesSurveySelect(): Promise<string> {
  const schema = await surveyLinkSchema();
  return [SALES_SURVEY_BASE_SELECT, schema.link ? "public_token, link_only" : null, schema.results ? "link_results" : null]
    .filter(Boolean)
    .join(", ");
}

/** Wiersz z bazy → pełny kształt (bez migracji: link wyłączony, wyniki dla linku wyłączone). */
export function normalizeSurveyRow(raw: unknown): SalesSurveyRow {
  const r = raw as Record<string, unknown>;
  return {
    ...(r as unknown as SalesSurveyRow),
    questions: Array.isArray(r.questions) ? (r.questions as SurveyQuestion[]) : [],
    public_token: typeof r.public_token === "string" && r.public_token ? r.public_token : null,
    link_only: r.link_only === true,
    link_results: r.link_results === true,
  };
}

function normalizeSurveyRows(data: unknown[] | null | undefined): SalesSurveyRow[] {
  return (data ?? []).map(normalizeSurveyRow);
}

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
  /** Link do ankiety bez logowania (`/ankieta/<token>`); null = link wyłączony. Nie wysyłać do handlowców. */
  public_token: string | null;
  /** Tylko przez link — handlowcy w OnTime jej nie dostają. */
  link_only: boolean;
  /** Osoby z linku widzą wyniki zbiorcze po zakończeniu (migracja 222; bez niej false). */
  link_results: boolean;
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
  /** Wszystkie odpowiedzi: handlowców w OnTime i z linku. */
  responseCount: number;
  /** Z tego odpowiedzi przez link (osoby bez konta). */
  linkResponseCount: number;
  access: SurveyAccess;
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

function toListItem(row: SalesSurveyRow, counts: ResponseCounts | undefined, now: Date, people: SurveyPeople): SurveyListItem {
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
    responseCount: counts?.total ?? 0,
    linkResponseCount: counts?.link ?? 0,
    access: surveyAccessOf(row),
    respondentCount: surveyAudienceOf(row, people.respondents).length,
    anonymous: row.anonymous,
    authorName: surveyAuthorName(row, people),
    audience: audienceChoiceOf(row),
  };
}

type ResponseCounts = { total: number; link: number };

async function responseCountsBySurvey(surveyIds: string[]): Promise<Map<string, ResponseCounts>> {
  const counts = new Map<string, ResponseCounts>();
  if (surveyIds.length === 0) return counts;
  const { data, error } = await createAdminClient()
    .from("sales_survey_responses")
    .select("survey_id, sales_person_id")
    .in("survey_id", surveyIds);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) {
    const c = counts.get(r.survey_id as string) ?? { total: 0, link: 0 };
    c.total += 1;
    if (!r.sales_person_id) c.link += 1;
    counts.set(r.survey_id as string, c);
  }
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
  let builder = createAdminClient().from("sales_surveys").select(await salesSurveySelect());
  if (filter) builder = builder.eq("created_by", filter.createdBy);
  const { data, error } = await builder.order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return normalizeSurveyRows(data);
}

async function toListItems(rows: SalesSurveyRow[], now: Date): Promise<SurveyListItem[]> {
  const [counts, people] = await Promise.all([responseCountsBySurvey(rows.map((r) => r.id)), fetchSurveyPeople()]);
  return rows.map((r) => toListItem(r, counts.get(r.id), now, people));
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
    .select(await salesSurveySelect())
    .in("status", ["open", "closed"])
    .order("published_at", { ascending: false });
  if (error) throw new Error(error.message);
  const groupId = await fetchSalesPersonGroupId(viewer.salesPersonId);
  const rows = normalizeSurveyRows(data).filter((r) =>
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
  return rows.map((r) => ({ ...toListItem(r, counts.get(r.id), now, people), answeredAt: answeredAt.get(r.id) ?? null }));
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
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await createAdminClient()
    .from("sales_surveys")
    .select(await salesSurveySelect())
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? normalizeSurveyRow(data) : null;
}

/** Ankieta po tokenie z linku; null = nieznany token, link wyłączony albo brak migracji 221. */
export async function fetchSurveyByPublicToken(token: string): Promise<SalesSurveyRow | null> {
  if (!isPublicSurveyToken(token) || !(await surveyLinkSchema()).link) return null;
  const { data, error } = await createAdminClient()
    .from("sales_surveys")
    .select(await salesSurveySelect())
    .eq("public_token", token)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? normalizeSurveyRow(data) : null;
}

/** Odpowiedź tej przeglądarki (skrót klucza z ciasteczka) — do „Zmień odpowiedzi” na stronie linku. */
export async function fetchPublicSurveyAnswers(
  surveyId: string,
  respondentKeyHash: string
): Promise<{ answers: SurveyAnswers; name: string | null; updatedAt: string } | null> {
  const { data, error } = await createAdminClient()
    .from("sales_survey_responses")
    .select("answers, respondent_name, updated_at")
    .eq("survey_id", surveyId)
    .eq("public_respondent_key", respondentKeyHash)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data
    ? {
        answers: (data.answers ?? {}) as SurveyAnswers,
        name: (data.respondent_name as string | null) ?? null,
        updatedAt: data.updated_at as string,
      }
    : null;
}

// ——— Zapis odpowiedzi ———
// Warunek „ankieta trwa i to ta sama publikacja” sprawdza sam INSERT (jedno zapytanie): odpowiedź nie wpadnie
// do ankiety zakończonej, cofniętej do szkicu, usuniętej ani (link) z wyłączonym lub wymienionym linkiem
// między odczytem ankiety a zapisem. published_at porównujemy z dokładnością do milisekund — tyle niesie Date w JS.

const SURVEY_STILL_OPEN_SQL = `s.status = 'open'
        AND (s.closes_at IS NULL OR s.closes_at > now())
        AND date_trunc('milliseconds', s.published_at) IS NOT DISTINCT FROM date_trunc('milliseconds', $PUB::timestamptz)`;

/** Handlowiec w OnTime: false = ankieta przestała przyjmować odpowiedzi. */
export async function saveSalesSurveyResponse(params: {
  surveyId: string;
  publishedAt: string | null;
  salesPersonId: string;
  profileId: string;
  answers: SurveyAnswers;
}): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO public.sales_survey_responses (survey_id, sales_person_id, profile_id, answers, updated_at)
     SELECT s.id, $2, $3, $4::jsonb, now()
       FROM public.sales_surveys s
      WHERE s.id = $1 AND ${SURVEY_STILL_OPEN_SQL.replace("$PUB", "$5")}
     ON CONFLICT (survey_id, sales_person_id)
     DO UPDATE SET answers = EXCLUDED.answers, profile_id = EXCLUDED.profile_id, updated_at = now()
     RETURNING id`,
    [params.surveyId, params.salesPersonId, params.profileId, JSON.stringify(params.answers), params.publishedAt]
  );
  return rows.length > 0;
}

export type PublicResponseSaveResult = "saved" | "closed" | "full";

/**
 * Osoba z linku: nowa odpowiedź albo zmiana (ten sam klucz z ciasteczka). Ten sam token co w adresie —
 * po „Utwórz nowy link” stara karta w przeglądarce nie zapisze już nic. Limit odpowiedzi liczy też sam INSERT.
 */
export async function savePublicSurveyResponse(params: {
  surveyId: string;
  token: string;
  publishedAt: string | null;
  respondentKeyHash: string;
  respondentName: string | null;
  answers: SurveyAnswers;
  maxResponses: number;
}): Promise<PublicResponseSaveResult> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO public.sales_survey_responses
       (survey_id, sales_person_id, profile_id, public_respondent_key, respondent_name, answers, updated_at)
     SELECT s.id, NULL, NULL, $3, $4, $5::jsonb, now()
       FROM public.sales_surveys s
      WHERE s.id = $1 AND s.public_token = $2 AND ${SURVEY_STILL_OPEN_SQL.replace("$PUB", "$6")}
        AND (
          EXISTS (SELECT 1 FROM public.sales_survey_responses r WHERE r.survey_id = s.id AND r.public_respondent_key = $3)
          OR (SELECT count(*) FROM public.sales_survey_responses r WHERE r.survey_id = s.id AND r.public_respondent_key IS NOT NULL) < $7
        )
     ON CONFLICT (survey_id, public_respondent_key)
     DO UPDATE SET answers = EXCLUDED.answers, respondent_name = EXCLUDED.respondent_name, updated_at = now()
     RETURNING id`,
    [
      params.surveyId,
      params.token,
      params.respondentKeyHash,
      params.respondentName,
      JSON.stringify(params.answers),
      params.publishedAt,
      params.maxResponses,
    ]
  );
  if (rows.length > 0) return "saved";
  const { rows: state } = await query<{ open: boolean }>(
    `SELECT (s.public_token = $2 AND ${SURVEY_STILL_OPEN_SQL.replace("$PUB", "$3")}) AS open
       FROM public.sales_surveys s WHERE s.id = $1`,
    [params.surveyId, params.token, params.publishedAt]
  );
  return state[0]?.open ? "full" : "closed";
}

/** Usunięcie jednej odpowiedzi z linku (spam, próba) — false, gdy jej już nie ma. Odpowiedzi handlowców nie rusza. */
export async function deletePublicSurveyResponse(surveyId: string, responseId: string): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `DELETE FROM public.sales_survey_responses
      WHERE id = $1 AND survey_id = $2 AND sales_person_id IS NULL
      RETURNING id`,
    [responseId, surveyId]
  );
  return rows.length > 0;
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
 * wyniki na bieżąco, nazwiska w ankiecie imiennej. sales = odbiorca ankiety w OnTime.
 * public = osoba z linku — tylko po zakończeniu i tylko gdy prowadzący włączył jej wyniki (`link_results`).
 */
export type SurveyResultsViewer = { kind: "owner" } | ({ kind: "sales" } & SurveySalesViewer) | { kind: "public" };

/** Filtr wyników prowadzącego: wszyscy, tylko handlowcy w OnTime albo tylko osoby z linku. */
export type SurveyResultsSource = "all" | "sales" | "link";

export type SurveyResultsData = {
  survey: SalesSurveyRow;
  status: SurveyStatus;
  /** Podsumowanie pytań (zawsze; po filtrze źródła). */
  summary: SurveyResultsSummary;
  /** Odpowiedzi osoba po osobie — TYLKO gdy widz zna nazwiska; inaczej pusta lista (wiersz osoby zdradza autora). */
  responses: SurveyResponseForResults[];
  /** Odpowiedzi po filtrze źródła (handlowcy + link). */
  responseCount: number;
  /** Z tego odpowiedzi przez link (osoby bez konta). */
  linkResponseCount: number;
  /** Liczby bez filtra — do zarządzania (usuwanie ankiety, cofnięcie do szkicu, karta linku). */
  totals: { all: number; link: number };
  respondentCount: number;
  /** Kto nie odpowiedział — tylko prowadzący przy imiennej ankiecie; inaczej null. */
  missing: string[] | null;
  /** Czy widz widzi nazwiska przy odpowiedziach. */
  showsNames: boolean;
  /** Imię kierownika-autora; null = dział zakupów. */
  authorName: string | null;
};

/** Podpis odpowiedzi z linku: wpisane imię z dopiskiem, żeby nie mylić z handlowcem o tym samym imieniu. */
export function publicRespondentLabel(name: string | null | undefined): string {
  return `${name?.trim() || "Bez podpisu"} (z linku)`;
}

/**
 * Wyniki ankiety z regułami widoczności w jednym miejscu:
 * - handlowiec dostaje wyniki dopiero po zamknięciu, tylko ankiety, która do niego trafiła,
 *   i nigdy nie widzi, kto co odpowiedział;
 * - osoba z linku — tylko po zakończeniu i gdy prowadzący na to pozwolił; też bez nazwisk;
 * - prowadzący (zakupy, kierownik-autor) widzą wyniki od publikacji, nazwiska tylko w ankiecie imiennej;
 * - bez nazwisk do przeglądarki idzie samo podsumowanie: bez wierszy osób, godzin i z wpisami
 *   każdego pytania posortowanymi osobno (nie da się złożyć odpowiedzi jednej osoby).
 * Zwraca null, gdy widz nie ma prawa do wyników (szkic, handlowiec przed zamknięciem albo spoza odbiorców).
 */
export async function fetchSurveyResults(
  id: string,
  viewer: SurveyResultsViewer,
  now = new Date(),
  options: { source?: SurveyResultsSource } = {}
): Promise<SurveyResultsData | null> {
  const survey = await fetchSurveyRow(id);
  if (!survey) return null;
  const status = effectiveSurveyStatus(survey, now);
  if (status === "draft") return null;
  if (viewer.kind !== "owner" && status !== "closed") return null;
  if (viewer.kind === "sales" && !(await isSurveyForSalesViewer(survey, viewer))) return null;
  if (viewer.kind === "public" && !survey.link_results) return null;

  const showsNames = viewer.kind === "owner" && !survey.anonymous;
  const schema = await surveyLinkSchema();
  const [{ data, error }, people] = await Promise.all([
    createAdminClient()
      .from("sales_survey_responses")
      .select(`id, sales_person_id, ${schema.link ? "respondent_name, " : ""}answers, submitted_at`)
      .eq("survey_id", id)
      .order("submitted_at", { ascending: true }),
    fetchSurveyPeople(),
  ]);
  if (error) throw new Error(error.message);
  const allRows = (data ?? []) as Record<string, unknown>[];
  // Filtr źródła tylko dla prowadzącego; pozostali widzą całość.
  const source = viewer.kind === "owner" ? (options.source ?? "all") : "all";
  const rows = allRows.filter((r) => (source === "sales" ? r.sales_person_id : source === "link" ? !r.sales_person_id : true));
  const respondents = source === "link" ? [] : surveyAudienceOf(survey, people.respondents);
  const nameById = new Map(people.respondents.map((r) => [r.salesPersonId, r.name]));

  const answered = new Set(rows.map((r) => r.sales_person_id as string | null).filter(Boolean));
  const responses: SurveyResponseForResults[] = showsNames
    ? rows.map((r) => ({
        id: r.id as string,
        source: r.sales_person_id ? ("sales" as const) : ("link" as const),
        name: r.sales_person_id
          ? (nameById.get(r.sales_person_id as string) ?? "Handlowiec spoza listy")
          : publicRespondentLabel(r.respondent_name as string | null),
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
    linkResponseCount: rows.filter((r) => !r.sales_person_id).length,
    totals: { all: allRows.length, link: allRows.filter((r) => !r.sales_person_id).length },
    respondentCount: respondents.length,
    missing: showsNames && source !== "link" ? respondents.filter((r) => !answered.has(r.salesPersonId)).map((r) => r.name) : null,
    showsNames,
    authorName: surveyAuthorName(survey, people),
  };
}

/** Czy ktokolwiek odpowiedział (OnTime albo link) — przed cofnięciem do szkicu. */
export async function surveyHasAnyResponse(surveyId: string): Promise<boolean> {
  const { rows } = await query<{ any: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM public.sales_survey_responses WHERE survey_id = $1) AS any`,
    [surveyId]
  );
  return rows[0]?.any === true;
}
