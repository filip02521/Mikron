"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { actionSetSurveyLink, actionSetSurveyLinkResults } from "@/app/actions/sales-surveys";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormNoticeMessage } from "@/components/ui/FormNoticeMessage";
import { Spinner } from "@/components/ui/Spinner";
import { usePreviewMutationBlocker } from "@/components/layout/usePreviewMutationBlocker";
import { surveyLinkPeopleText } from "@/components/surveys/survey-ui";
import { cn } from "@/lib/cn";
import { checkboxBrandClass } from "@/lib/ui/ontime-theme";

/** Kopiowanie do schowka także na http w sieci LAN (bez `navigator.clipboard` poza HTTPS). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* niżej zapasowa droga */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Link do ankiety dla osób bez konta (np. wklejony na Slacku): kopiowanie linku i gotowej wiadomości,
 * wyniki dla osób z linku po zakończeniu, włączenie, nowy link, wyłączenie.
 * Zakończona ankieta: link nadal otwiera stronę z informacją „zakończona”. Liczbę odpowiedzi z linku podają wyniki niżej.
 */
export function SurveyLinkCard({
  surveyId,
  publicUrl,
  linkOnly,
  isOpen,
  title,
  deadlineText,
  linkResults,
  linkResultsAvailable,
  linkResponseCount,
  linkAvailable,
}: {
  title: string;
  /** „do pt 12.12” albo null (bez terminu) — do gotowej wiadomości. */
  deadlineText: string | null;
  /** Osoby z linku zobaczą wyniki zbiorcze po zakończeniu. */
  linkResults: boolean;
  /** Migracja 222 wgrana (przełącznik wyników). */
  linkResultsAvailable: boolean;
  linkResponseCount: number;
  /** Migracja 221 wgrana — bez niej link nie zadziała. */
  linkAvailable: boolean;
  surveyId: string;
  /** Pełny adres linku; null = link wyłączony. */
  publicUrl: string | null;
  linkOnly: boolean;
  isOpen: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<null | "link" | "message">(null);
  const [busy, setBusy] = useState<null | "on" | "off" | "results">(null);
  const [confirm, setConfirm] = useState<null | "renew" | "off">(null);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const { blockIfReadOnly } = usePreviewMutationBlocker((message) => setNotice({ tone: "error", text: message }));

  if (!publicUrl && !isOpen) return null;

  const slackMessage = publicUrl
    ? `Ankieta: ${title}\n${deadlineText ? `Odpowiedzi ${deadlineText}. ` : ""}Zajmie chwilę, bez logowania: ${publicUrl}`
    : "";

  async function copy(kind: "link" | "message") {
    if (!publicUrl) return;
    if (!(await copyText(kind === "link" ? publicUrl : slackMessage))) {
      inputRef.current?.select();
      setNotice({ tone: "error", text: "Nie udało się skopiować samodzielnie. Adres jest zaznaczony — skopiuj go Ctrl+C." });
      return;
    }
    setNotice(null);
    setCopied(kind);
    window.setTimeout(() => setCopied((c) => (c === kind ? null : c)), 2500);
  }

  async function setResults(visible: boolean) {
    if (blockIfReadOnly()) return;
    setBusy("results");
    setNotice(null);
    try {
      const result = await actionSetSurveyLinkResults(surveyId, visible);
      setNotice(
        result.ok
          ? {
              tone: "success",
              text: visible ? "Osoby z linkiem zobaczą wyniki zbiorcze po zakończeniu." : "Osoby z linkiem nie zobaczą wyników.",
            }
          : { tone: "error", text: result.error }
      );
      if (result.ok) router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function setLink(enabled: boolean) {
    if (blockIfReadOnly()) return;
    setBusy(enabled ? "on" : "off");
    setNotice(null);
    try {
      const result = await actionSetSurveyLink(surveyId, enabled);
      if (!result.ok) {
        setNotice({ tone: "error", text: result.error });
        return;
      }
      setNotice({
        tone: "success",
        text: enabled
          ? publicUrl
            ? "Nowy link gotowy. Stary już nie działa."
            : "Link gotowy. Skopiuj go i wyślij."
          : "Link wyłączony. Osoby bez konta nie otworzą już ankiety.",
      });
      router.refresh();
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <Card className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-slate-900">Link do ankiety</h2>
        <p className="text-[0.8125rem] leading-snug text-slate-600">
          {publicUrl
            ? isOpen
              ? "Każdy, kto otworzy link, odpowie bez logowania. Wklej go np. na Slacku."
              : linkResults
                ? "Ankieta jest zakończona: pod linkiem są wyniki zbiorcze, bez nazwisk."
                : "Ankieta jest zakończona: link pokazuje tylko tę informację."
            : linkAvailable
              ? "Ankieta jest tylko w OnTime. Włącz link, żeby odpowiedziały też osoby bez konta."
              : "Link zadziała po uruchomieniu migracji 221 w panelu migracji."}
          {publicUrl && linkResponseCount > 0 ? ` Do tej pory: ${surveyLinkPeopleText(linkResponseCount)}.` : ""}
        </p>
      </div>

      {publicUrl ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            ref={inputRef}
            readOnly
            value={publicUrl}
            aria-label="Adres linku do ankiety"
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-11 w-full min-w-0 rounded-md border border-slate-200 bg-slate-50 px-3 font-mono text-[0.8125rem] text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:min-h-10"
          />
          <Button className="min-h-11 shrink-0 sm:min-h-10" onClick={() => void copy("link")}>
            {copied === "link" ? "Skopiowano" : "Kopiuj link"}
          </Button>
          {isOpen ? (
            <Button variant="secondary" className="min-h-11 shrink-0 sm:min-h-10" onClick={() => void copy("message")}>
              {copied === "message" ? "Skopiowano" : "Kopiuj wiadomość na Slacka"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {publicUrl && linkResultsAvailable ? (
        <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 text-[0.9375rem] leading-snug text-slate-700 sm:min-h-9">
          <input
            type="checkbox"
            className={cn(checkboxBrandClass, "mt-0.5")}
            checked={linkResults}
            disabled={busy !== null}
            onChange={(e) => void setResults(e.target.checked)}
          />
          <span>Pokaż osobom z linkiem wyniki zbiorcze po zakończeniu (bez nazwisk)</span>
        </label>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {!publicUrl ? (
          <Button
            variant="secondary"
            className="min-h-11 sm:min-h-10"
            disabled={busy !== null || !linkAvailable}
            onClick={() => void setLink(true)}
          >
            {busy === "on" ? <Spinner size="sm" /> : null}
            Włącz link
          </Button>
        ) : isOpen ? (
          <>
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => setConfirm("renew")}>
              Utwórz nowy link
            </Button>
            {linkOnly ? null : (
              <Button variant="ghost" className="min-h-11 sm:min-h-10" disabled={busy !== null} onClick={() => setConfirm("off")}>
                Wyłącz link
              </Button>
            )}
          </>
        ) : null}
      </div>

      {notice ? <FormNoticeMessage message={notice} /> : null}

      <ConfirmDialog
        open={confirm === "renew"}
        title="Utworzyć nowy link?"
        message="Stary link przestanie działać, np. ten wklejony już na Slacku. Odpowiedzi wysłane przez stary link zostają w wynikach."
        confirmLabel="Utwórz nowy link"
        pending={busy === "on"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void setLink(true)}
      />
      <ConfirmDialog
        open={confirm === "off"}
        title="Wyłączyć link?"
        message="Osoby bez konta nie otworzą już ankiety. Handlowcy nadal odpowiadają w OnTime, a odpowiedzi z linku zostają w wynikach."
        confirmLabel="Wyłącz link"
        pending={busy === "off"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void setLink(false)}
      />
    </Card>
  );
}
