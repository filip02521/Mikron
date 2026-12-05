import { describe, expect, it } from "vitest";
import { surveyAccessFrom, surveyAccessOf, isInSurveyAudience, surveyAudienceOf } from "@/lib/surveys/access";
import { isAuthLayoutPath } from "@/lib/auth/auth-layout-paths";
import { isSurveyAnswerEmpty, validateSurveyAnswers, newSurveyQuestion } from "@/lib/surveys/model";
import {
  hashPublicRespondentKey,
  isPublicRespondentKey,
  isPublicSurveyToken,
  newPublicRespondentKey,
  newPublicSurveyToken,
  normalizePublicRespondentName,
  publicRespondentCookieName,
  publicSurveyPath,
} from "@/lib/surveys/public-link";

describe("token linku i klucz przeglądarki", () => {
  it("token ma 32 znaki base64url, każdy inny, i przechodzi własną walidację", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newPublicSurveyToken()));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(isPublicSurveyToken(t)).toBe(true);
    expect(publicSurveyPath("abc")).toBe("/ankieta/abc");
  });

  it("odrzuca tokeny spoza formatu (id ankiety, wstrzyknięcia, puste)", () => {
    for (const bad of ["", "x".repeat(31), "x".repeat(33), "00000000-0000-0000-0000-000000000000", "a".repeat(31) + "'", null, 42]) {
      expect(isPublicSurveyToken(bad)).toBe(false);
    }
  });

  it("klucz przeglądarki: format, skrót sha256, nazwa ciasteczka bez myślników", () => {
    const key = newPublicRespondentKey();
    expect(isPublicRespondentKey(key)).toBe(true);
    expect(isPublicRespondentKey("krótki")).toBe(false);
    expect(hashPublicRespondentKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPublicRespondentKey(key)).toBe(hashPublicRespondentKey(key));
    expect(publicRespondentCookieName("1b2c3d4e-0000-4000-8000-00000000abcd")).toBe("ontime_ankieta_1b2c3d4e000040008000" + "00000000abcd");
  });
});

describe("imię osoby z linku", () => {
  it("w ankiecie imiennej wymagane, przycięte i bez podwójnych spacji", () => {
    expect(normalizePublicRespondentName("  Jan   Kowalski ", false)).toEqual({ name: "Jan Kowalski", error: null });
    expect(normalizePublicRespondentName(" ", false).error).toBe("Wpisz imię i nazwisko.");
    expect(normalizePublicRespondentName(undefined, false).error).toBe("Wpisz imię i nazwisko.");
    expect(normalizePublicRespondentName("x".repeat(500), false).name).toHaveLength(120);
  });

  it("w ankiecie anonimowej nigdy nie zapisujemy imienia, nawet wpisanego", () => {
    expect(normalizePublicRespondentName("Jan Kowalski", true)).toEqual({ name: null, error: null });
  });
});

describe("kto odpowiada (OnTime / link)", () => {
  it("nieznana wartość z formularza = tylko OnTime", () => {
    expect(surveyAccessFrom("link")).toBe("link");
    expect(surveyAccessFrom("app_link")).toBe("app_link");
    expect(surveyAccessFrom("cokolwiek")).toBe("app");
    expect(surveyAccessFrom(undefined)).toBe("app");
  });

  it("stan z wiersza: token i link_only", () => {
    expect(surveyAccessOf({ public_token: null, link_only: false })).toBe("app");
    expect(surveyAccessOf({ public_token: "t", link_only: false })).toBe("app_link");
    expect(surveyAccessOf({ public_token: "t", link_only: true })).toBe("link");
  });

  it("ankieta tylko przez link nie trafia do żadnego handlowca", () => {
    const row = { created_by: "zakupy-1", audience_group_ids: null, link_only: true };
    expect(isInSurveyAudience(row, { profileId: "h1", groupId: null })).toBe(false);
    expect(surveyAudienceOf(row, [{ profileId: "h1", groupId: "g" }])).toEqual([]);
    expect(isInSurveyAudience({ ...row, link_only: false }, { profileId: "h1", groupId: null })).toBe(true);
  });
});

describe("strona linku bez menu aplikacji", () => {
  it("/ankieta/<token> ma lekki układ, inne ścieżki bez zmian", () => {
    expect(isAuthLayoutPath("/ankieta/abc")).toBe(true);
    expect(isAuthLayoutPath("/login")).toBe(true);
    expect(isAuthLayoutPath("/ankieta")).toBe(false);
    expect(isAuthLayoutPath("/tablica/ankiety")).toBe(false);
  });
});

describe("odpowiedzi-śmieci z publicznego formularza", () => {
  it("wartość nie-obiekt nie rzuca wyjątku, tylko liczy się jak brak odpowiedzi", () => {
    expect(isSurveyAnswerEmpty(true as never)).toBe(true);
    expect(isSurveyAnswerEmpty([] as never)).toBe(true);
    const q = { ...newSurveyQuestion("single"), id: "q1", title: "Co?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    const { errors } = validateSurveyAnswers([q], { q1: true, q2: { choice: "a" } });
    expect(errors.q1).toBe("Odpowiedz na to pytanie.");
  });
});
