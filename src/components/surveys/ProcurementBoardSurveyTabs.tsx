"use client";

import { useRouter } from "next/navigation";
import { DepartmentBoardTabBar } from "@/components/department-board/DepartmentBoardSalesChrome";

/** Zakładki Tablicy zakupów na stronach ankiet: „Ankiety” wybrana, pozostałe prowadzą z powrotem na Tablicę. */
export function ProcurementBoardSurveyTabs({ openSurveys }: { openSurveys: number }) {
  const router = useRouter();
  return (
    <DepartmentBoardTabBar
      activeTab="announcements"
      hideCounts
      onTabChange={(tab) => router.push(`/zakupy/tablica?widok=${tab === "questions" ? "pytania" : "ogloszenia"}`)}
      surveysTab={{ href: "/zakupy/tablica/ankiety", count: openSurveys, active: true }}
    />
  );
}
