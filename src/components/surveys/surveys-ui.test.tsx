/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SurveyFillForm } from "./SurveyFillForm";
import { SurveyResults } from "./SurveyResults";
import { surveyFromText, surveyPrivacyText } from "./survey-ui";
import { newSurveyQuestion } from "@/lib/surveys/model";
import { summarizeSurveyResults, summarizeSurveyResultsWithoutNames, type SurveyResponseForResults } from "@/lib/surveys/results";
import type { SurveyQuestion } from "@/lib/surveys/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(cleanup);

const single: SurveyQuestion = {
  ...newSurveyQuestion("single"),
  id: "s",
  title: "Który materiał?",
  options: [
    { id: "a", label: "Akryl" },
    { id: "b", label: "Gips" },
  ],
};
const text: SurveyQuestion = { ...newSurveyQuestion("text"), id: "t", title: "Uwagi", required: false };

describe("SurveyFillForm", () => {
  it("puste wysłanie pokazuje błąd przy pytaniu obowiązkowym, nie przy nieobowiązkowym; odpowiedź go zdejmuje", async () => {
    const onSubmit = vi.fn(async () => ({ ok: true }));
    render(
      <SurveyFillForm intro="" anonymous={false} questions={[single, text]} mode="live" submitLabel="Wyślij odpowiedzi" onSubmit={onSubmit} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Wyślij odpowiedzi" }));
    expect(await screen.findAllByText("Odpowiedz na to pytanie.")).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "Gips" }));
    expect(screen.queryByText("Odpowiedz na to pytanie.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wyślij odpowiedzi" }));
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ s: { choice: "b" } }));
  });

  it("niewysłane odpowiedzi wracają po przeładowaniu i znikają po wysłaniu", async () => {
    const key = "test-ankieta";
    window.localStorage.setItem(key, JSON.stringify({ s: { choice: "a" } }));
    const onSubmit = vi.fn(async () => ({ ok: true }));
    render(
      <SurveyFillForm intro="" anonymous={false} questions={[single, text]} mode="live" submitLabel="Wyślij odpowiedzi" onSubmit={onSubmit} draftStorageKey={key} />
    );
    expect(await screen.findByText(/Przywróciliśmy odpowiedzi/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Akryl" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Gips" }));
    expect(JSON.parse(window.localStorage.getItem(key)!)).toEqual({ s: { choice: "b" } });
    fireEvent.click(screen.getByRole("button", { name: "Wyślij odpowiedzi" }));
    await vi.waitFor(() => expect(window.localStorage.getItem(key)).toBeNull());
  });

  it("mówi przed wysłaniem, kto zobaczy odpowiedzi", () => {
    render(<SurveyFillForm intro="" anonymous questions={[single]} mode="preview" submitLabel="Wyślij" />);
    expect(screen.getByText(/nikt, także dział zakupów/)).toBeTruthy();
  });
});

describe("SurveyResults", () => {
  const responses = (name: string | null): SurveyResponseForResults[] => [
    { name: name ?? null, submittedAt: name ? "2026-12-01T10:00:00Z" : "", answers: { s: { choice: "a" }, t: "Brak akrylu w Gądkach" } },
  ];

  it("handlowiec (bez nazwisk): wyniki i wpisy są, nazwisk i karty osób nie ma", () => {
    render(
      <SurveyResults
        title="A"
        questions={[single, text]}
        summary={summarizeSurveyResultsWithoutNames([single, text], responses(null).map((r) => r.answers))}
        responses={[]}
        responseCount={1}
        respondentCount={5}
        missing={null}
        showsNames={false}
        anonymous={false}
      />
    );
    expect(screen.getByText("Odpowiedziało 1 z 5 handlowców")).toBeTruthy();
    expect(screen.getByText("Brak akrylu w Gądkach")).toBeTruthy();
    expect(screen.queryByText("Odpowiedzi osób")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pokaż, kto co odpowiedział" })).toBeNull();
  });

  it("zakupy przy imiennej: karta osób i lista brakujących", () => {
    render(
      <SurveyResults
        title="A"
        questions={[single, text]}
        summary={summarizeSurveyResults([single, text], responses("Anna"))}
        responses={responses("Anna")}
        responseCount={1}
        respondentCount={2}
        missing={["Jan"]}
        showsNames
        anonymous={false}
      />
    );
    const people = screen.getByText("Odpowiedzi osób").closest("div")!.parentElement!;
    expect(within(people).getByRole("button", { name: "Anna" })).toBeTruthy();
    expect(screen.getByText("Bez odpowiedzi: 1")).toBeTruthy();
    // Nazwiska przy odpowiedziach dopiero po przełączniku (domyślnie wyniki bez szumu).
    expect(screen.queryByText("Anna", { selector: "p" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, kto co odpowiedział" }));
    expect(screen.getAllByText("Anna", { selector: "p" }).length).toBeGreaterThan(0);
  });
});

describe("ankieta kierownika", () => {
  it("handlowiec wie, że imię zobaczy autor i dział zakupów", () => {
    const single = { ...newSurveyQuestion("single"), title: "Co kupują?", options: [{ id: "a", label: "Rękawice" }] };
    render(<SurveyFillForm intro="" anonymous={false} authorName="Ewa N." questions={[single]} mode="preview" submitLabel="Wyślij odpowiedzi" />);
    expect(screen.getByText(/Ewa N\. i dział zakupów zobaczą Twoje imię/)).toBeTruthy();
  });

  it("anonimowa ankieta kierownika ukrywa nazwiska także przed autorem", () => {
    expect(surveyPrivacyText(true, "owner", "Ewa N.")).toMatch(/także autor ankiety i dział zakupów/);
    expect(surveyPrivacyText(true, "owner", null)).toMatch(/także dział zakupów/);
    expect(surveyFromText(null)).toBe("pyta dział zakupów");
    expect(surveyFromText("Ewa N.")).toBe("pyta Ewa N.");
  });
});
