import { describe, expect, it } from "vitest";
import { newSurveyQuestion } from "@/lib/surveys/model";
import {
  summarizeSurveyResults,
  summarizeSurveyResultsWithoutNames,
  surveyResultsCsv,
  surveySummaryCsv,
} from "@/lib/surveys/results";
import type { SurveyResponseForResults } from "@/lib/surveys/results";
import { SURVEY_OTHER_CHOICE, type SurveyQuestion } from "@/lib/surveys/types";

function q(kind: SurveyQuestion["kind"], patch: Partial<SurveyQuestion>): SurveyQuestion {
  return { ...newSurveyQuestion(kind), title: "Pytanie", ...patch };
}

const single = q("single", {
  id: "s",
  title: "Który klej?",
  options: [
    { id: "a", label: "Akrylowy" },
    { id: "b", label: "Cyjanoakrylowy" },
  ],
  allowOther: true,
});
const multi = q("multi", { id: "m", options: [{ id: "x", label: "X" }, { id: "y", label: "Y" }] });
const scale = q("scale", { id: "sc", scaleMax: 5 });
const num = q("number", { id: "n", unit: "szt." });
const text = q("text", { id: "t", required: false });
const questions = [single, multi, scale, num, text];

const responses: SurveyResponseForResults[] = [
  { name: "Anna", submittedAt: "2026-12-01T10:00:00Z", answers: { s: { choice: "a" }, m: { choices: ["x", "y"] }, sc: 5, n: 10, t: "Pytają o „nowy”; też" } },
  { name: "Jan", submittedAt: "2026-12-02T10:00:00Z", answers: { s: { choice: SURVEY_OTHER_CHOICE, other: "Żywica" }, m: { choices: ["x"] }, sc: 2, n: 30 } },
  { name: "Zofia", submittedAt: "2026-12-03T10:00:00Z", answers: { s: { choice: "a" }, m: { choices: ["x"] }, sc: 4, n: 20 } },
];

describe("summarizeSurveyResults", () => {
  const summary = summarizeSurveyResults(questions, responses);

  it("liczy wybory, udziały i „Inne”", () => {
    const r = summary.questions[0]!;
    expect(r.type).toBe("choice");
    if (r.type !== "choice") return;
    expect(r.options.map((o) => [o.label, o.count])).toEqual([["Akrylowy", 2], ["Cyjanoakrylowy", 0], ["Inne", 1]]);
    expect(r.options[0]!.share).toBeCloseTo(2 / 3);
    expect(r.options[0]!.names).toEqual(["Anna", "Zofia"]);
    expect(r.others).toEqual([{ value: "Żywica", name: "Jan" }]);
  });

  it("kilka wyborów: udział liczony od osób, nie od zaznaczeń", () => {
    const r = summary.questions[1]!;
    if (r.type !== "choice") throw new Error("choice");
    expect(r.options.map((o) => o.share)).toEqual([1, 1 / 3]);
  });

  it("skala: średnia, mediana i rozkład", () => {
    const r = summary.questions[2]!;
    if (r.type !== "scale") throw new Error("scale");
    expect(r.average).toBeCloseTo(11 / 3);
    expect(r.median).toBe(4);
    expect(r.distribution.map((d) => d.count)).toEqual([0, 1, 0, 1, 1]);
  });

  it("liczba: suma, zakres i wartości od największej", () => {
    const r = summary.questions[3]!;
    if (r.type !== "number") throw new Error("number");
    expect([r.sum, r.min, r.max, r.median]).toEqual([60, 10, 30, 20]);
    expect(r.values.map((v) => v.value)).toEqual([30, 20, 10]);
  });

  it("tekst: pominięte pytanie liczy się jako bez odpowiedzi", () => {
    const r = summary.questions[4]!;
    expect([r.answered, r.skipped]).toEqual([1, 2]);
  });

  it("bez nazwisk na wejściu nie ma nazwisk na wyjściu", () => {
    const anon = summarizeSurveyResults(questions, responses.map((r) => ({ ...r, name: null })));
    expect(JSON.stringify(anon)).not.toMatch(/Anna|Jan|Zofia/);
  });

  it("zero odpowiedzi nie dzieli przez zero", () => {
    const empty = summarizeSurveyResults(questions, []);
    const r = empty.questions[2]!;
    if (r.type !== "scale") throw new Error("scale");
    expect(r.average).toBeNull();
    expect(empty.questions[0]!.type === "choice" && empty.questions[0]!.options[0]!.share).toBe(0);
  });
});

describe("widz bez nazwisk", () => {
  const anon = summarizeSurveyResultsWithoutNames(questions, responses.map((r) => r.answers));

  it("bez nazwisk, a wpisy pytania posortowane osobno (nie da się złożyć osoby z kolejności)", () => {
    expect(JSON.stringify(anon)).not.toMatch(/Anna|Jan|Zofia/);
    const others = anon.questions[0]!;
    if (others.type !== "choice") throw new Error("choice");
    expect(others.others).toEqual([{ value: "Żywica", name: null }]);
    const nums = anon.questions[3]!;
    if (nums.type !== "number") throw new Error("number");
    expect(nums.values.map((v) => v.value)).toEqual([30, 20, 10]);
  });

  it("CSV zbiorcze: pytanie, odpowiedź, liczba — bez wierszy osób", () => {
    const csv = surveySummaryCsv(anon).replace("\uFEFF", "");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("Pytanie;Odpowiedź;Liczba;Udział");
    expect(lines).toContain("Który klej?;Akrylowy;2;67%");
    expect(csv).not.toMatch(/Anna|Jan|Zofia|2026-12/);
  });
});

describe("surveyResultsCsv", () => {
  it("imienna: nazwisko, data i odpowiedzi; komórki ze średnikiem w cudzysłowie", () => {
    const csv = surveyResultsCsv(questions, responses);
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(lines[0]).toBe("Handlowiec;Wysłano;Który klej?;Pytanie;Pytanie;Pytanie;Pytanie");
    expect(lines[1]).toBe('Anna;2026-12-01;Akrylowy;X, Y;5 z 5;10 szt.;"Pytają o „nowy”; też"');
  });

  it("anonimowa: bez kolumny nazwisk i daty", () => {
    const csv = surveyResultsCsv(questions, responses.map((r) => ({ ...r, name: null })));
    expect(csv).not.toMatch(/Anna|Handlowiec|2026-12-01/);
  });
});

describe("CSV z odpowiedziami z linku", () => {
  const t = q("text", { id: "t", title: "Uwagi" });
  it("dokłada kolumnę „Skąd”, gdy są odpowiedzi z linku", () => {
    const csv = surveyResultsCsv(
      [t],
      [
        { name: "Ewa Nowak", answers: { t: "a" }, submittedAt: "2026-12-01T10:00:00Z", source: "sales" },
        { name: "Anna (z linku)", answers: { t: "b" }, submittedAt: "2026-12-02T10:00:00Z", source: "link" },
      ]
    );
    const [header, first, second] = csv.replace(/^﻿/, "").split("\r\n");
    expect(header).toBe("Osoba;Wysłano;Skąd;Uwagi");
    expect(first).toBe("Ewa Nowak;2026-12-01;OnTime;a");
    expect(second).toBe("Anna (z linku);2026-12-02;link;b");
  });

  it("bez odpowiedzi z linku zostaje dawny układ", () => {
    const csv = surveyResultsCsv([t], [{ name: "Ewa", answers: { t: "a" }, submittedAt: "2026-12-01T10:00:00Z" }]);
    expect(csv.replace(/^﻿/, "").split("\r\n")[0]).toBe("Handlowiec;Wysłano;Uwagi");
  });
});
