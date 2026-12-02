import { SectionTabNav } from "@/components/ui/SectionTabNav";

/** Tablica handlowca: pytania do zakupów i ankiety od zakupów i kierowników (DESIGN.md → strona z zakładkami = jedna pozycja menu). */
export function SalesBoardTabs({ active, pendingSurveys }: { active: "questions" | "surveys"; pendingSurveys: number }) {
  return (
    <SectionTabNav
      ariaLabel="Tablica"
      activeTab={active}
      tabs={[
        { id: "questions", label: "Pytania", hint: "Twoje pytania do działu zakupów i odpowiedzi", href: "/tablica" },
        {
          id: "surveys",
          label: "Ankiety",
          hint: pendingSurveys > 0 ? `Do wypełnienia: ${pendingSurveys}` : "Ankiety od działu zakupów i kierowników",
          href: "/tablica/ankiety",
          badgeCount: pendingSurveys,
        },
      ]}
    />
  );
}
