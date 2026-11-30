import { describe, expect, it } from "vitest";
import {
  changeSurveyQuestionKind,
  effectiveSurveyStatus,
  formatSurveyAnswer,
  newSurveyQuestion,
  surveyClosesAtFromDeadlineKey,
  surveyDeadlineKeyFromClosesAt,
  surveyEndedAtIso,
  validateSurveyAnswers,
  validateSurveyDraft,
} from "@/lib/surveys/model";
import { SURVEY_OTHER_CHOICE, type SurveyQuestion } from "@/lib/surveys/types";

function q(kind: SurveyQuestion["kind"], patch: Partial<SurveyQuestion> = {}): SurveyQuestion {
  return { ...newSurveyQuestion(kind), title: "Pytanie", ...patch };
}

describe("validateSurveyDraft", () => {
  it("szkic wymaga tylko tytułu", () => {
    const { issues } = validateSurveyDraft({ title: "  ", questions: [] }, { forPublish: false });
    expect(issues.map((i) => i.field)).toEqual(["title"]);
    expect(validateSurveyDraft({ title: "A", questions: [q("single", { title: "" })] }, { forPublish: false }).issues).toEqual([]);
  });

  it("publikacja wymaga pytań, treści i dwóch różnych odpowiedzi; puste odpowiedzi znikają", () => {
    expect(validateSurveyDraft({ title: "A", questions: [] }, { forPublish: true }).issues[0]?.field).toBe("questions");

    const single = q("single", {
      options: [
        { id: "a", label: "Tak" },
        { id: "b", label: "  " },
      ],
    });
    const res = validateSurveyDraft({ title: "A", questions: [single, q("text", { title: "" })] }, { forPublish: true });
    expect(res.value.questions[0]!.options.map((o) => o.label)).toEqual(["Tak"]);
    expect(res.issues.map((i) => i.field).sort()).toEqual(["options", "questionTitle"]);

    const dup = q("multi", { options: [{ id: "a", label: "X" }, { id: "b", label: "x" }] });
    expect(validateSurveyDraft({ title: "A", questions: [dup] }, { forPublish: true }).issues[0]?.message).toMatch(/tę samą treść/);
  });

  it("termin w przeszłości i odwrócony zakres liczby blokują publikację", () => {
    const num = q("number", { numberMin: 10, numberMax: 5 });
    const res = validateSurveyDraft(
      { title: "A", deadlineKey: "2026-11-01", questions: [num] },
      { forPublish: true, todayKey: "2026-11-30" }
    );
    expect(res.issues.map((i) => i.field).sort()).toEqual(["deadline", "number"]);
  });

  it("odrzuca nieznany rodzaj i przycina skalę do 3–10", () => {
    const res = validateSurveyDraft(
      { title: "A", questions: [{ ...q("scale"), scaleMax: 50 }, { ...q("text"), kind: "bogus" as never }] },
      { forPublish: false }
    );
    expect(res.value.questions).toHaveLength(1);
    expect(res.value.questions[0]!.scaleMax).toBe(10);
  });
});

describe("changeSurveyQuestionKind", () => {
  it("jeden → kilka wyborów zachowuje odpowiedzi i treść", () => {
    const single = q("single", { title: "Co?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    const multi = changeSurveyQuestionKind(single, "multi");
    expect(multi.kind).toBe("multi");
    expect(multi.title).toBe("Co?");
    expect(multi.options.map((o) => o.label)).toEqual(["A", "B"]);
  });
});

describe("validateSurveyAnswers", () => {
  const single = q("single", { id: "s", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], allowOther: true });
  const multi = q("multi", { id: "m", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }], maxChoices: 2 });
  const yn = q("yes_no", { id: "y" });
  const scale = q("scale", { id: "sc", scaleMax: 5 });
  const num = q("number", { id: "n", numberMin: 0, numberMax: 100, unit: "szt." });
  const text = q("text", { id: "t", required: false });
  const all = [single, multi, yn, scale, num, text];

  it("przyjmuje poprawne odpowiedzi i porządkuje wybory jak w ankiecie", () => {
    const { answers, errors } = validateSurveyAnswers(all, {
      s: { choice: "b" },
      m: { choices: ["b", "a", "a", "zzz"] },
      y: "no",
      sc: 4,
      n: "12",
      t: "  ok  ",
      obce: "x",
    });
    expect(errors).toEqual({});
    expect(answers).toEqual({ s: { choice: "b" }, m: { choices: ["a", "b"] }, y: "no", sc: 4, n: 12, t: "ok" });
  });

  it("zgłasza brak wymaganej odpowiedzi, a pomija niewymaganą", () => {
    const { answers, errors } = validateSurveyAnswers(all, {});
    expect(Object.keys(errors)).toEqual(["s", "m", "y", "sc", "n"]);
    expect(answers).toEqual({});
  });

  it("pilnuje „Inne”, limitu wyborów, skali, zakresu i „nie wiem”", () => {
    const { errors } = validateSurveyAnswers(all, {
      s: { choice: SURVEY_OTHER_CHOICE, other: " " },
      m: { choices: ["a", "b", "c"] },
      y: "unsure",
      sc: 6,
      n: 101,
    });
    expect(errors.s).toMatch(/Inne/);
    expect(errors.m).toBe("Zaznacz najwyżej 2.");
    expect(errors.y).toBeDefined();
    expect(errors.sc).toMatch(/od 1 do 5/);
    expect(errors.n).toBe("Wpisz liczbę od 0 do 100 szt.");
  });

  it("liczba całkowita, gdy pytanie tego wymaga", () => {
    expect(validateSurveyAnswers([num], { n: 2.5 }).errors.n).toBe("Wpisz liczbę całkowitą.");
    expect(validateSurveyAnswers([{ ...num, integerOnly: false }], { n: "2,5" }).answers.n).toBe(2.5);
  });
});

describe("termin i stan", () => {
  it("ostatni dzień → północ następnego dnia w Warszawie i z powrotem", () => {
    const closes = surveyClosesAtFromDeadlineKey("2026-12-12")!;
    expect(closes).toBe("2026-12-12T23:00:00.000Z");
    expect(surveyDeadlineKeyFromClosesAt(closes)).toBe("2026-12-12");
    expect(surveyClosesAtFromDeadlineKey("")).toBeNull();
  });

  it("zakończona terminem pokazuje ostatni dzień, nie północ po nim", () => {
    const closesAt = surveyClosesAtFromDeadlineKey("2026-12-07")!;
    expect(surveyDeadlineKeyFromClosesAt(surveyEndedAtIso({ closed_at: null, closes_at: closesAt }))).toBe("2026-12-07");
    expect(surveyEndedAtIso({ closed_at: "2026-12-03T09:00:00Z", closes_at: closesAt })).toBe("2026-12-03T09:00:00Z");
    expect(surveyEndedAtIso({ closed_at: null, closes_at: null })).toBeNull();
  });

  it("otwarta po terminie liczy się jako zamknięta", () => {
    const survey = { status: "open" as const, closes_at: "2026-12-12T23:00:00.000Z" };
    expect(effectiveSurveyStatus(survey, new Date("2026-12-12T22:59:00Z"))).toBe("open");
    expect(effectiveSurveyStatus(survey, new Date("2026-12-12T23:00:00Z"))).toBe("closed");
    expect(effectiveSurveyStatus({ status: "draft", closes_at: null })).toBe("draft");
  });
});

describe("formatSurveyAnswer", () => {
  it("pisze odpowiedź zdaniem", () => {
    const multi = q("multi", { options: [{ id: "a", label: "Klej" }], allowOther: true });
    expect(formatSurveyAnswer(multi, { choices: ["a", SURVEY_OTHER_CHOICE], other: "Gips" })).toBe("Klej, Inne: Gips");
    expect(formatSurveyAnswer(q("number", { unit: "zł" }), 2.5)).toBe("2,5 zł");
    expect(formatSurveyAnswer(q("scale", { scaleMax: 10 }), 7)).toBe("7 z 10");
  });
});
