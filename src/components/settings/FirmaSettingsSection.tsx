"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { actionSetFirmaWrites } from "@/app/actions/firma-settings";
import { SettingToggleRow, settingCardInsetClass, settingRowsClass } from "@/components/settings/SettingToggleRow";
import { Card, CardHeader } from "@/components/ui/Card";
import { cn } from "@/lib/cn";

/** Zapis firmy AI w imieniu zalogowanej osoby. `otherEmail`: zapis jest teraz włączony na innym koncie. */
export function FirmaSettingsSection({ mine, otherEmail, canTakeOver }: { mine: boolean; otherEmail: string | null; canTakeOver: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const change = (enabled: boolean) =>
    start(async () => {
      setError(null);
      try {
        const res = await actionSetFirmaWrites(enabled);
        if (!res.ok) setError(res.message);
        router.refresh();
      } catch {
        setError("Nie udało się zapisać ustawienia. Spróbuj ponownie.");
      }
    });

  return (
    <Card padding={false} className="overflow-hidden">
      <CardHeader inset title="Firma AI" description="Zapisy, które zatwierdzasz w biurze firmy AI." />
      <div className={settingRowsClass}>
        <SettingToggleRow
          label="Firma AI zapisuje w OnTime w moim imieniu"
          description={
            otherEmail ? (
              <>
                Teraz włączone na koncie: <strong className="font-medium text-slate-700">{otherEmail}</strong>.{" "}
                {canTakeOver ? "Włączenie przeniesie zapisy na Twoje konto." : "Zmieni to ta osoba albo administrator."}
              </>
            ) : (
              "Dostawcy, terminy zamówień, prośby, tablica, zamówienia, cenniki, odprawy, zęby i Gądki: tylko to, co wcześniej zatwierdzisz w biurze, i z Twoim podpisem. Kont, ustawień i usuwania nie ma na liście."
            )
          }
          checked={mine}
          disabled={pending || (otherEmail != null && !canTakeOver)}
          onChange={change}
        />
      </div>
      {error ? (
        <p className={cn(settingCardInsetClass, "pt-0 text-sm text-red-700")} role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
