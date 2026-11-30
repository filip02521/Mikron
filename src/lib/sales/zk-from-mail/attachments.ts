/**
 * Załączniki wybranego maila: które czytamy (PDF — biblioteka, zdjęcie — Gemini po kliknięciu), a których nie.
 * Obrazki z podpisów (logo, ikonki) są wpięte w treść i małe — pomijamy je, żeby nie zaśmiecały listy.
 */

export type ZkAttachmentKind = "pdf" | "image" | "other";

export type ZkAttachmentRef = { filename: string; attachmentId: string; size: number; mimeType: string; inline?: boolean };

/** Obrazek wpięty w treść mniejszy od tego to prawie zawsze logo albo ikonka ze stopki; zrzut koszyka ma setki KB. */
const INLINE_IMAGE_MIN_BYTES = 30 * 1024;
const IMAGE_MIN_BYTES = 8 * 1024;
/** Z jednego maila czytamy najwyżej tyle PDF-ów (zamówienie to zwykle jeden). */
export const ZK_MAIL_MAX_PDFS = 3;

export function zkAttachmentKind(a: Pick<ZkAttachmentRef, "filename" | "mimeType">): ZkAttachmentKind {
  if (a.mimeType === "application/pdf" || /\.pdf$/i.test(a.filename)) return "pdf";
  if (/^image\/(jpe?g|png|webp)$/i.test(a.mimeType) || /\.(jpe?g|png|webp)$/i.test(a.filename)) return "image";
  return "other";
}

/** Załączniki do pokazania handlowcowi, w kolejności z maila, bez ikonek ze stopki. */
export function zkVisibleAttachments<T extends ZkAttachmentRef>(refs: T[]): Array<T & { kind: ZkAttachmentKind }> {
  return refs
    .map((a) => ({ ...a, kind: zkAttachmentKind(a) }))
    .filter((a) => {
      if (a.kind === "image") return a.size >= (a.inline ? INLINE_IMAGE_MIN_BYTES : IMAGE_MIN_BYTES);
      return !a.inline;
    });
}

/** Etykieta źródła pozycji pokazywana przy wierszu. */
export function zkAttachmentSource(kind: ZkAttachmentKind, filename: string): string {
  return `${kind === "pdf" ? "PDF" : "Zdjęcie"}: ${filename}`;
}
