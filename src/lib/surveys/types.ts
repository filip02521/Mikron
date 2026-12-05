/**
 * Ankiety dla handlowców: zakupy układają pytania, handlowcy odpowiadają, wyniki po zamknięciu widzą wszyscy.
 * Pytania i odpowiedzi trzymamy w jsonb (`sales_surveys.questions`, `sales_survey_responses.answers`),
 * więc jeden płaski kształt pytania niesie ustawienia wszystkich rodzajów (nieużywane pola zostają domyślne).
 */

export const SURVEY_QUESTION_KINDS = ["single", "multi", "yes_no", "scale", "number", "text"] as const;
export type SurveyQuestionKind = (typeof SURVEY_QUESTION_KINDS)[number];

export type SurveyStatus = "draft" | "open" | "closed";

/**
 * Kto odpowiada: tylko w OnTime (handlowcy), w OnTime i przez link, albo tylko przez link
 * (każdy z linkiem, bez konta — np. link wklejony na Slacku).
 */
export const SURVEY_ACCESS = ["app", "app_link", "link"] as const;
export type SurveyAccess = (typeof SURVEY_ACCESS)[number];

export type SurveyOption = { id: string; label: string };

export type SurveyQuestion = {
  id: string;
  kind: SurveyQuestionKind;
  title: string;
  /** Doprecyzowanie pod pytaniem (opcjonalne). */
  help: string;
  required: boolean;
  /** Jeden / kilka wyborów. */
  options: SurveyOption[];
  /** Jeden / kilka wyborów: pole „Inne” z własnym tekstem. */
  allowOther: boolean;
  /** Kilka wyborów: najwyżej tyle zaznaczeń (null = bez limitu). */
  maxChoices: number | null;
  /** Tak / nie: trzecia odpowiedź „Nie wiem”. */
  allowUnsure: boolean;
  /** Skala od 1 do scaleMax (3–10). */
  scaleMax: number;
  minLabel: string;
  maxLabel: string;
  /** Liczba. */
  unit: string;
  numberMin: number | null;
  numberMax: number | null;
  integerOnly: boolean;
  /** Tekst: kilka zdań zamiast jednej linii. */
  long: boolean;
};

export const SURVEY_OTHER_CHOICE = "__other__";

export type SurveyChoiceAnswer = { choice: string; other?: string };
export type SurveyMultiAnswer = { choices: string[]; other?: string };
export type SurveyYesNoAnswer = "yes" | "no" | "unsure";

/** Wartość odpowiedzi zależy od rodzaju pytania (patrz `validateSurveyAnswers`). */
export type SurveyAnswerValue = string | number | SurveyChoiceAnswer | SurveyMultiAnswer;
export type SurveyAnswers = Record<string, SurveyAnswerValue>;

export type SurveyDraftInput = {
  title: string;
  intro: string;
  anonymous: boolean;
  /** YYYY-MM-DD (ostatni dzień na odpowiedzi, Warszawa) albo pusty = bez terminu. */
  deadlineKey: string;
  questions: SurveyQuestion[];
  /** Tylko ankieta kierownika: „Mój zespół” albo „Cały dział handlowy” (grupy liczy serwer). */
  audience?: "all" | "team";
  /** Brak = „app” (tylko w OnTime). */
  access?: SurveyAccess;
  /** Osoby z linku widzą wyniki zbiorcze po zakończeniu (tylko przy ankiecie z linkiem). */
  linkResults?: boolean;
};

export const SURVEY_LIMITS = {
  title: 200,
  intro: 4000,
  questionTitle: 300,
  questionHelp: 600,
  optionLabel: 200,
  options: 30,
  questions: 40,
  unit: 20,
  textShort: 300,
  textLong: 4000,
  other: 300,
  respondentName: 120,
} as const;

export const SURVEY_SCALE_MAX_RANGE = { min: 3, max: 10 } as const;

export const SURVEY_KIND_LABEL: Record<SurveyQuestionKind, string> = {
  single: "Jeden wybór",
  multi: "Kilka wyborów",
  yes_no: "Tak / nie",
  scale: "Skala",
  number: "Liczba",
  text: "Tekst",
};

/** Jedno zdanie o tym, co dostaje handlowiec — w wyborze rodzaju pytania. */
export const SURVEY_KIND_HINT: Record<SurveyQuestionKind, string> = {
  single: "Zaznacza jedną z Twoich odpowiedzi",
  multi: "Zaznacza kilka odpowiedzi",
  yes_no: "Odpowiada tak albo nie",
  scale: "Ocenia od 1 do wybranej liczby",
  number: "Wpisuje liczbę, np. sztuki",
  text: "Pisze własnymi słowami",
};
