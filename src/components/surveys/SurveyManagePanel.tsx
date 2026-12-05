"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  actionChangeSurveyDeadline,
  actionCloseSurvey,
  actionDeleteSurvey,
  actionDuplicateSurvey,
  actionUnpublishSurvey,
} from "@/app/actions/sales-surveys";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Field";
import { FormNoticeMessage } from "@/components/ui/FormNoticeMessage";
import { Spinner } from "@/components/ui/Spinner";
import { usePreviewMutationBlocker } from "@/components/layout/usePreviewMutationBlocker";
import { surveyResponsesText } from "@/components/surveys/survey-ui";
import { polishPluralWord } from "@/lib/email/polish-plural";
import { addDaysToKey } from "@/lib/orders/zd-automat-daily";
import { todayDateKeyInWarsaw } from "@/lib/time/warsaw";

type Busy = null | "deadline" | "close" | "copy" | "delete" | "unpublish";

/**
 * Zarządzanie opublikowaną ankietą (zakupy albo kierownik-autor). Trwająca: termin i „Zakończ teraz”.
 * Każda: kopia jako nowy szkic (ankieta cykliczna) i usunięcie z odpowiedziami.
 */
export function SurveyManagePanel({
  surveyId,
  statusSentence,
  canChangeDeadline,
  endedByDeadline,
  canClose,
  deadlineKey,
  responseCount,
  basePath,
  forTeam,
  linkOnly = false,
}: {
  /** Tylko przez link — wyniki widzi tylko prowadzący, odpowiadają osoby z linku. */
  linkOnly?: boolean;
  /** Ankieta zespołu kierownika — wyniki widzą tylko jego handlowcy. */
  forTeam: boolean;
  /** Lista ankiet prowadzącego: `/zakupy/tablica/ankiety` albo `/tablica/ankiety` (kierownik). */
  basePath: string;
  surveyId: string;
  statusSentence: string;
  canChangeDeadline: boolean;
  /** Termin minął (nie „Zakończ teraz”) — zmiana terminu wznawia ankietę. */
  endedByDeadline: boolean;
  canClose: boolean;
  deadlineKey: string;
  responseCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [confirm, setConfirm] = useState<null | "close" | "delete" | "unpublish">(null);
  const [editDeadline, setEditDeadline] = useState(false);
  // Po minionym terminie stara data nic nie da — proponujemy tydzień od dziś.
  const [deadline, setDeadline] = useState(() =>
    endedByDeadline ? addDaysToKey(todayDateKeyInWarsaw(), 7) : deadlineKey
  );
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const { blockIfReadOnly } = usePreviewMutationBlocker((message) => setNotice({ tone: "error", text: message }));

  async function run(kind: Exclude<Busy, null>) {
    if (blockIfReadOnly()) return;
    setBusy(kind);
    setNotice(null);
    try {
      const result =
        kind === "deadline"
          ? await actionChangeSurveyDeadline(surveyId, deadline)
          : kind === "close"
            ? await actionCloseSurvey(surveyId)
            : kind === "copy"
              ? await actionDuplicateSurvey(surveyId)
              : kind === "unpublish"
                ? await actionUnpublishSurvey(surveyId)
                : await actionDeleteSurvey(surveyId);
      if (!result.ok) {
        setNotice({ tone: "error", text: result.error });
        return;
      }
      if (kind === "copy") router.push(`${basePath}/${result.id}`);
      // Szkic otwiera się w edytorze pod tym samym adresem.
      else if (kind === "unpublish") router.refresh();
      else if (kind === "delete") router.push(basePath);
      else {
        setEditDeadline(false);
        setNotice({
          tone: "success",
          text:
            kind === "close"
              ? linkOnly
                ? "Ankieta zakończona. Link pokazuje teraz, że odpowiedzi nie można już wysłać."
                : `Ankieta zakończona. Wyniki widzą teraz ${forTeam ? "handlowcy z zespołu" : "wszyscy handlowcy"}.`
              : endedByDeadline
                ? "Ankieta wznowiona z nowym terminem."
                : "Termin zmieniony.",
        });
        router.refresh();
      }
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-[0.9375rem] font-semibold text-slate-900">{statusSentence}</p>
        <div className="flex flex-wrap gap-2">
          {canChangeDeadline && !editDeadline ? (
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => setEditDeadline(true)}>
              {endedByDeadline ? "Wznów z nowym terminem" : "Zmień termin"}
            </Button>
          ) : null}
          {canClose ? (
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => setConfirm("close")}>
              Zakończ teraz
            </Button>
          ) : null}
          {canClose && responseCount === 0 ? (
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => setConfirm("unpublish")}>
              Cofnij do szkicu
            </Button>
          ) : null}
          <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => void run("copy")}>
            {busy === "copy" ? <Spinner size="sm" /> : null}
            Zrób kopię jako szkic
          </Button>
          <Button
            variant="ghost"
            className="min-h-11 text-red-700 hover:bg-red-50 hover:text-red-800 sm:min-h-10"
            disabled={busy !== null}
            onClick={() => setConfirm("delete")}
          >
            Usuń
          </Button>
        </div>
      </div>

      {editDeadline ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-3">
          {endedByDeadline ? (
            <p className="w-full text-[0.8125rem] leading-snug text-slate-600">
              Ankieta wróci do handlowców. Handlowcy, którzy nie odpowiedzieli, będą mogli to zrobić, a wyniki zobaczą znowu po nowym terminie.
            </p>
          ) : null}
          <label className="text-[0.9375rem] text-slate-700" htmlFor="ankieta-termin">
            Ostatni dzień na odpowiedzi
          </label>
          <Input
            id="ankieta-termin"
            type="date"
            className="w-auto min-w-[10rem]"
            min={todayDateKeyInWarsaw()}
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
          <Button className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => void run("deadline")}>
            {busy === "deadline" ? <Spinner size="sm" /> : null}
            {endedByDeadline ? "Wznów ankietę" : deadline ? "Zapisz termin" : "Zapisz bez terminu"}
          </Button>
          <Button variant="ghost" className="min-h-11 sm:min-h-10" onClick={() => setEditDeadline(false)}>
            Anuluj
          </Button>
        </div>
      ) : null}

      {notice ? <FormNoticeMessage message={notice} /> : null}

      <ConfirmDialog
        open={confirm === "close"}
        title="Zakończyć ankietę teraz?"
        message={
          linkOnly
            ? "Nikt nie będzie mógł już odpowiadać ani zmieniać odpowiedzi przez link."
            : `Handlowcy nie będą mogli już odpowiadać ani zmieniać odpowiedzi. ${forTeam ? "Handlowcy z zespołu" : "Wszyscy handlowcy"} zobaczą wyniki.`
        }
        confirmLabel="Zakończ ankietę"
        pending={busy === "close"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void run("close")}
      />
      <ConfirmDialog
        open={confirm === "unpublish"}
        title="Cofnąć ankietę do szkicu?"
        message={
          linkOnly
            ? "Nikt jeszcze nie odpowiedział, więc możesz poprawić pytania. Do ponownej publikacji link pokaże „Ten link nie działa”."
            : "Nikt jeszcze nie odpowiedział, więc możesz poprawić pytania. Do ponownej publikacji handlowcy nie zobaczą ankiety na Tablicy ani w „Moje”."
        }
        confirmLabel="Cofnij do szkicu"
        pending={busy === "unpublish"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void run("unpublish")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title="Usunąć ankietę?"
        summary={
          responseCount > 0
            ? `Razem z nią ${polishPluralWord(responseCount, "znika", "znikają", "znika")} ${surveyResponsesText(responseCount)}.`
            : null
        }
        message="Ankieta zniknie z Tablicy u wszystkich, razem z wynikami. Tego nie da się cofnąć."
        confirmLabel="Usuń ankietę"
        danger
        pending={busy === "delete"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void run("delete")}
      />
    </Card>
  );
}
