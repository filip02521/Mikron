"use client";

import { useState } from "react";
import type { ZkMailAttachment } from "@/app/actions/zk-from-mail";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { IconCamera, IconPaperclip } from "@/components/icons/StrokeIcons";
import { panelTypography } from "@/lib/ui/ontime-theme";
import { polishPlural } from "@/lib/email/polish-plural";
import { cn } from "@/lib/cn";

/** Stan odczytu załącznika przez AI (zdjęcie albo skan PDF bez tekstu); `preview` = zdjęcie do porównania. */
export type AttachmentRead = { state: "reading" } | { state: "done"; count: number; preview?: string | null } | { state: "error"; message: string };

/** „Pokaż zdjęcie” — całe zdjęcie pod wierszem pliku, do porównania z odczytem AI. */
export function PhotoToggle({ src }: { src: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-[0.8125rem] text-indigo-700 underline underline-offset-2 hover:text-indigo-800"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Schowaj zdjęcie" : "Pokaż zdjęcie"}
      </button>
      {open ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL z odczytu, bez optymalizacji Next
        <img src={src} alt="Zdjęcie zamówienia" className="basis-full max-h-[28rem] w-auto max-w-full rounded border border-slate-200 object-contain" />
      ) : null}
    </>
  );
}

const pozycje = (n: number) => polishPlural(n, "pozycja", "pozycje", "pozycji");

/**
 * Załączniki wybranego maila — jeden status na wiersz:
 * PDF z tekstem jest czytany od razu (pozycje w liście), zdjęcie i skan czyta AI po kliknięciu, reszty nie czytamy.
 */
export function ZkMailAttachments({
  attachments,
  pdfCounts,
  reads,
  disabled,
  onRead,
}: {
  attachments: ZkMailAttachment[];
  /** Pozycje z każdego PDF-a po ostatnim rozpoznaniu (po nazwie pliku). */
  pdfCounts: Record<string, number>;
  reads: Record<string, AttachmentRead>;
  disabled: boolean;
  onRead: (a: ZkMailAttachment) => void;
}) {
  if (!attachments.length) return null;
  const aiReadable = attachments.some((a) => a.kind === "image" || (a.kind === "pdf" && !a.pdfText));
  return (
    <section aria-label="Załączniki maila" className="space-y-1.5 border-t border-slate-100 pt-3">
      <h3 className="text-xs font-semibold text-slate-600">Załączniki ({attachments.length})</h3>
      <ul className="space-y-1.5">
        {attachments.map((a) => {
          const read = reads[a.filename];
          const needsAi = a.kind === "image" || (a.kind === "pdf" && !a.pdfText);
          let status: React.ReactNode;
          if (a.kind === "other") status = <span className={panelTypography.rowMeta}>Nie czytamy tego pliku, przepisz pozycje ręcznie</span>;
          else if (!needsAi) status = <span className={panelTypography.rowMeta}>PDF odczytany: {pozycje(pdfCounts[a.filename] ?? 0)} w liście</span>;
          else if (read?.state === "reading")
            status = (
              <span role="status" className={cn("inline-flex items-center gap-1.5", panelTypography.rowMeta)}>
                <Spinner className="h-3.5 w-3.5" /> Czytam {a.kind === "pdf" ? "skan" : "zdjęcie"}, do pół minuty…
              </span>
            );
          else if (read?.state === "done")
            status = (
              <span className="inline-flex flex-wrap items-center gap-x-3">
                <span className={panelTypography.rowMeta}>{read.count ? `Dodano ${polishPlural(read.count, "pozycję", "pozycje", "pozycji")} do sprawdzenia` : "Nie znaleziono pozycji, wpisz je ręcznie"}</span>
                {read.preview ? <PhotoToggle src={read.preview} /> : null}
              </span>
            );
          else
            status = (
              <span className="inline-flex flex-wrap items-center gap-2">
                {read?.state === "error" ? <span className="text-[0.8125rem] text-red-700">{read.message}</span> : null}
                <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onRead(a)}>
                  {a.kind === "pdf" ? "Odczytaj skan" : "Odczytaj zdjęcie"}
                </Button>
              </span>
            );
          return (
            <li key={a.filename} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-slate-700">
                {a.kind === "image" ? <IconCamera className="h-4 w-4 shrink-0 text-slate-500" /> : <IconPaperclip className="h-4 w-4 shrink-0 text-slate-500" />}
                <span className="break-all">{a.filename}</span>
              </span>
              {status}
            </li>
          );
        })}
      </ul>
      {aiReadable ? <p className={panelTypography.rowMeta}>Zdjęcia i skany czyta AI (Google), każda pozycja z nich jest do sprawdzenia.</p> : null}
    </section>
  );
}
