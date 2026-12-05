import { BrandMomentLayout } from "@/components/brand/BrandMomentLayout";

/** Nieznany, wyłączony albo jeszcze nieopublikowany link — bez „Zaloguj się”: osoba z linku zwykle nie ma konta. */
export default function PublicSurveyNotFound() {
  return (
    <BrandMomentLayout
      title="Ten link nie działa"
      description="Ankieta mogła zostać usunięta albo autor wyłączył link. Poproś osobę, która go wysłała, o nowy."
    />
  );
}
