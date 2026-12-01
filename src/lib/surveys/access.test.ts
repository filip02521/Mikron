import { describe, expect, it } from "vitest";
import {
  audienceChoiceOf,
  audienceGroupIdsForChoice,
  canManageSurvey,
  isInSurveyAudience,
  surveyAudienceOf,
} from "@/lib/surveys/access";

const procurementSurvey = { created_by: "zakupy-1", audience_group_ids: null };
const managerTeamSurvey = { created_by: "kier-a", audience_group_ids: ["g-polnoc"] };
const managerAllSurvey = { created_by: "kier-a", audience_group_ids: null };

describe("canManageSurvey", () => {
  it("zakupy prowadzą każdą ankietę, także kierownika", () => {
    const zakupy = { profileId: "zakupy-2", kind: "procurement" } as const;
    expect(canManageSurvey(zakupy, procurementSurvey)).toBe(true);
    expect(canManageSurvey(zakupy, managerTeamSurvey)).toBe(true);
  });

  it("kierownik prowadzi tylko swoją ankietę", () => {
    expect(canManageSurvey({ profileId: "kier-a", kind: "manager" }, managerTeamSurvey)).toBe(true);
    expect(canManageSurvey({ profileId: "kier-b", kind: "manager" }, managerTeamSurvey)).toBe(false);
    expect(canManageSurvey({ profileId: "kier-a", kind: "manager" }, procurementSurvey)).toBe(false);
  });

  it("ankieta bez autora nie należy do żadnego kierownika", () => {
    expect(canManageSurvey({ profileId: "kier-a", kind: "manager" }, { created_by: null, audience_group_ids: null })).toBe(false);
  });
});

describe("isInSurveyAudience", () => {
  it("ankieta działu trafia do każdego handlowca, też bez grupy", () => {
    expect(isInSurveyAudience(procurementSurvey, { profileId: "h-1", groupId: null })).toBe(true);
    expect(isInSurveyAudience(managerAllSurvey, { profileId: "h-2", groupId: "g-poludnie" })).toBe(true);
  });

  it("ankieta zespołu trafia tylko do jego grup", () => {
    expect(isInSurveyAudience(managerTeamSurvey, { profileId: "h-1", groupId: "g-polnoc" })).toBe(true);
    expect(isInSurveyAudience(managerTeamSurvey, { profileId: "h-2", groupId: "g-poludnie" })).toBe(false);
    expect(isInSurveyAudience(managerTeamSurvey, { profileId: "h-3", groupId: null })).toBe(false);
  });

  it("autor nie dostaje własnej ankiety do wypełnienia", () => {
    expect(isInSurveyAudience(managerAllSurvey, { profileId: "kier-a", groupId: "g-polnoc" })).toBe(false);
    expect(isInSurveyAudience(managerTeamSurvey, { profileId: "kier-a", groupId: "g-polnoc" })).toBe(false);
  });

  it("surveyAudienceOf liczy odbiorców konkretnej ankiety", () => {
    const people = [
      { profileId: "h-1", groupId: "g-polnoc" },
      { profileId: "h-2", groupId: "g-poludnie" },
      { profileId: "kier-a", groupId: "g-polnoc" },
      { profileId: null, groupId: "g-polnoc" },
    ];
    expect(surveyAudienceOf(managerTeamSurvey, people).map((p) => p.profileId)).toEqual(["h-1", null]);
    expect(surveyAudienceOf(procurementSurvey, people)).toHaveLength(4);
  });
});

describe("audienceGroupIdsForChoice", () => {
  it("cały dział zapisuje null, zespół — grupy kierownika", () => {
    expect(audienceGroupIdsForChoice("all", ["g-1"])).toBeNull();
    expect(audienceGroupIdsForChoice("team", ["g-1", "g-2", "g-1"])).toEqual(["g-1", "g-2"]);
    expect(audienceChoiceOf({ audience_group_ids: ["g-1"] })).toBe("team");
    expect(audienceChoiceOf({ audience_group_ids: null })).toBe("all");
  });

  it("kierownik bez grup nie wyśle ankiety „do zespołu”", () => {
    expect(() => audienceGroupIdsForChoice("team", [])).toThrow(/Cały dział/);
  });
});
