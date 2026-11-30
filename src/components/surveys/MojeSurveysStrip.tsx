import Link from "next/link";
import { PageAttentionStrip } from "@/components/ui/PageAttentionStrip";
import { buttonClass } from "@/components/ui/Button";
import { IconClipboardPen } from "@/components/icons/StrokeIcons";
import { surveyDeadlineText } from "@/components/surveys/survey-ui";
import { fetchSurveysForSales } from "@/lib/data/sales-surveys";

/**
 * Pas uwagi w „Moje”: ankiety od zakupów bez odpowiedzi tego handlowca.
 * Błąd odczytu nie psuje strony startowej — pas wtedy po prostu się nie pokazuje.
 */
export async function MojeSurveysStrip({ salesPersonId }: { salesPersonId: string }) {
  const items = await fetchSurveysForSales(salesPersonId).catch(() => []);
  const pending = items.filter((s) => s.status === "open" && !s.answeredAt);
  if (pending.length === 0) return null;
  const first = pending[0]!;
  const deadline = surveyDeadlineText(first.closesAt);
  return (
    <PageAttentionStrip
      icon={<IconClipboardPen size={18} />}
      title={pending.length === 1 ? "Ankieta od zakupów czeka na Twoje odpowiedzi" : `Ankiety od zakupów do wypełnienia: ${pending.length}`}
      hint={pending.length === 1 ? `„${first.title}”${deadline ? `, ${deadline}` : ""}` : undefined}
      actions={
        <Link
          href={pending.length === 1 ? `/tablica/ankiety/${first.id}` : "/tablica/ankiety"}
          className={buttonClass("secondary", "md", "min-h-11 sm:min-h-9")}
        >
          {pending.length === 1 ? "Wypełnij ankietę" : "Zobacz ankiety"}
        </Link>
      }
    />
  );
}
