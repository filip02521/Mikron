"use client";

import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { emailIconPublicPath, replaceEmailIconCids } from "@/lib/email/email-icons";

/**
 * Bezpieczny podgląd HTML maila.
 * Pusty `sandbox=""` (wszystkie restrykcje) w praktyce często daje pustą ramkę —
 * zostawiamy blokadę skryptów, ale pozwalamy na same-origin dla srcDoc.
 */
export function EmailHtmlPreview({
  html,
  className,
}: {
  html: string;
  className?: string;
}) {
  const srcDoc = useMemo(() => {
    // Ikony rodzaju maila idą jako załącznik inline (cid:) — w podglądzie bierzemy je z /public.
    const withIcons = replaceEmailIconCids(html ?? "", emailIconPublicPath);
    const body = withIcons.trim() || "<p style=\"color:#64748b\">(brak treści HTML)</p>";
    // Opakowanie, gdy log ma tylko fragment body (smoke / stare wpisy).
    if (/<html[\s>]/i.test(body)) return body;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/></head><body style="margin:16px;font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#0f172a;">${body}</body></html>`;
  }, [html]);

  return (
    <div className={cn("space-y-3", className)}>
      <iframe
        title="Podgląd treści e-maila"
        sandbox="allow-same-origin"
        srcDoc={srcDoc}
        className="theme-light h-[min(70vh,36rem)] w-full rounded-md border border-slate-200 bg-card"
      />
      <details>
        <summary className="inline-flex min-h-9 cursor-pointer select-none items-center rounded-md px-1 text-xs font-medium text-slate-600 hover:text-slate-900">
          Źródło HTML
        </summary>
        <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-[0.6875rem] leading-relaxed text-slate-700 whitespace-pre-wrap break-all">
          {html || "(puste)"}
        </pre>
      </details>
    </div>
  );
}
