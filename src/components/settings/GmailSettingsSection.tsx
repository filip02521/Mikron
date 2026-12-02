"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { actionDisconnectGmail, actionSaveEmailSignature } from "@/app/actions/gmail";
import { IconMail } from "@/components/icons/StrokeIcons";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { settingCardInsetClass } from "@/components/settings/SettingToggleRow";
import { cn } from "@/lib/cn";
import { EMAIL_SIGNATURE_MAX } from "@/lib/email/signature";
import { buttonPrimaryClass, controlFocusClass } from "@/lib/ui/ontime-theme";

const SIGNATURE_PLACEHOLDER = "Pozdrawiam / Best regards\nImię Nazwisko\nDział dostaw\ntel. 61 847 58 58\nMikran sp. z o.o.";

/** Połączenie z firmowym Gmailem — wysyłka zamówień ZD z własnej skrzynki. */
export function GmailSettingsSection({
  connectedEmail,
  canReadReplies = false,
  signature: savedSignature,
  unavailable = false,
  purpose = "send",
  shadowLearning = false,
}: {
  connectedEmail: string | null;
  /** Połączenie ze zgodą na odczyt odpowiedzi dostawców (gmail.readonly). */
  canReadReplies?: boolean;
  signature: string;
  /** Nie udało się odczytać połączenia z bazy — karta z komunikatem zamiast przycisków. */
  unavailable?: boolean;
  /** `read` — handlowiec: tylko odczyt maili do „Nowe ZK z maila”, bez wysyłki i podpisu. */
  purpose?: "send" | "read";
  /** Skrzynka w pilotażu trybu cienia — OnTime sam czyta nowe maile z zamówieniami (sekcja 13 planu ZK z maila). */
  shadowLearning?: boolean;
}) {
  const readOnly = purpose === "read";
  const router = useRouter();
  const signatureId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState(savedSignature);
  const [signatureSaved, setSignatureSaved] = useState(savedSignature);
  const [savingSignature, startSaveSignature] = useTransition();
  const [signatureInfo, setSignatureInfo] = useState<string | null>(null);

  const saveSignature = () =>
    startSaveSignature(async () => {
      setSignatureInfo(null);
      try {
        const res = await actionSaveEmailSignature(signature);
        if (!res.ok) {
          setSignatureInfo(res.message);
          return;
        }
        setSignature(res.signature);
        setSignatureSaved(res.signature);
        setSignatureInfo("Zapisano podpis.");
      } catch {
        setSignatureInfo("Nie udało się zapisać podpisu. Spróbuj ponownie.");
      }
    });

  const disconnect = () =>
    start(async () => {
      setError(null);
      try {
        await actionDisconnectGmail();
        router.refresh();
      } catch {
        setError("Nie udało się odłączyć Gmaila. Spróbuj ponownie.");
      }
    });

  return (
    <Card padding={false} className="overflow-hidden">
      <CardHeader
        inset
        title="Gmail"
        description={
          readOnly && shadowLearning
            ? "Maile z zamówieniami klientów na ekranie „Nowe ZK z maila”. W pilotażu OnTime co 2 godziny sam czyta nowe maile wyglądające na zamówienie i porównuje je z Twoimi ZK, żeby lepiej rozpoznawać klientów i towary. Zapisuje tylko nadawcę, temat i odczytane pozycje, na 90 dni. Nic nie wysyła i niczego nie zmienia w skrzynce."
            : readOnly
            ? "Maile z zamówieniami klientów na ekranie „Nowe ZK z maila”. OnTime pokazuje maile z ostatnich 14 dni i czyta tylko ten, który otworzysz. Nic nie wysyła i niczego nie zmienia w skrzynce."
            : "Wysyłanie zamówień i odpowiedzi do dostawców z Twojej skrzynki. OnTime czyta tylko maile od adresów i domen z kart dostawców (Poczta dostawców w Asystencie) - reszty poczty nie przegląda."
        }
      />
      {unavailable ? (
        <p className={cn(settingCardInsetClass, "text-sm text-red-700")} role="alert">
          Nie udało się odczytać połączenia z Gmailem. Odśwież stronę; jeśli to nie pomoże, zgłoś problem administratorowi.
        </p>
      ) : (
        <div className={cn(settingCardInsetClass, "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between")}>
          {connectedEmail ? (
            <>
              <p className="text-sm text-slate-700">
                Połączono: <span className="font-medium text-slate-900">{connectedEmail}</span>.
                {readOnly ? null : " Wysłane maile zobaczysz w „Wysłanych” w Gmailu."}
                {!canReadReplies ? (
                  <span className="mt-1 block text-amber-800">
                    {readOnly
                      ? "Połącz ponownie i zgódź się na odczyt poczty, żeby wybierać maile z zamówieniami."
                      : "Połącz ponownie i zgódź się na odczyt, żeby widzieć odpowiedzi dostawców w Poczcie dostawców (Asystent)."}
                  </span>
                ) : null}
              </p>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {!canReadReplies ? (
                  <a
                    href="/api/google/connect?returnTo=/ustawienia"
                    className={cn(
                      buttonPrimaryClass,
                      "inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-sm font-medium"
                    )}
                  >
                    Połącz ponownie
                  </a>
                ) : null}
                <Button type="button" variant="ghost" className="min-h-10" disabled={pending} onClick={disconnect}>
                  {pending ? "Odłączam…" : "Odłącz"}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-700">
                {readOnly
                  ? "Połącz swoje konto, żeby wybierać maile z zamówieniami klientów zamiast je wklejać."
                  : "Połącz swoje konto, żeby po utworzeniu ZD wysyłać zamówienie jednym kliknięciem."}
              </p>
              <a
                href="/api/google/connect?returnTo=/ustawienia"
                className={cn(
                  buttonPrimaryClass,
                  "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium"
                )}
              >
                <IconMail size={16} aria-hidden />
                Połącz z Gmailem
              </a>
            </>
          )}
        </div>
      )}
      {error ? (
        <p className={cn(settingCardInsetClass, "pt-0 text-sm text-red-700")} role="alert">
          {error}
        </p>
      ) : null}
      {connectedEmail && !readOnly ? (
        <div className={cn(settingCardInsetClass, "space-y-2 border-t border-slate-100")}>
          <label htmlFor={signatureId} className="text-sm font-medium text-slate-900">
            Podpis w mailach z OnTime
          </label>
          <p className="text-xs leading-snug text-slate-500">
            Gmail nie dokleja tu podpisu ze skrzynki — ten tekst trafi na koniec treści zamówienia (możesz go zmienić
            przed wysyłką).
          </p>
          <textarea
            id={signatureId}
            value={signature}
            onChange={(e) => {
              setSignature(e.target.value);
              setSignatureInfo(null);
            }}
            rows={5}
            maxLength={EMAIL_SIGNATURE_MAX}
            placeholder={SIGNATURE_PLACEHOLDER}
            className={cn(controlFocusClass, "w-full rounded-md border border-slate-200 bg-card px-3 py-2 text-sm")}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              className="min-h-10"
              disabled={savingSignature || signature.trim() === signatureSaved.trim()}
              onClick={saveSignature}
            >
              {savingSignature ? "Zapisuję…" : "Zapisz podpis"}
            </Button>
            {signatureInfo ? (
              <p className="text-sm text-slate-600" role="status">
                {signatureInfo}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
