import { readFileSync } from "fs";
import { join } from "path";
import {
  emailIconCid,
  emailIconFileName,
  emailIconsUsedIn,
  type EmailIcon,
} from "@/lib/email/email-icons";
import type { SmtpAttachment } from "@/lib/services/smtp-transport";

const cache = new Map<EmailIcon, Buffer | null>();

function readIcon(icon: EmailIcon): Buffer | null {
  if (cache.has(icon)) return cache.get(icon)!;
  let content: Buffer | null = null;
  try {
    content = readFileSync(join(process.cwd(), "public", "email-icons", emailIconFileName(icon)));
  } catch (err) {
    // Brak pliku nie blokuje wysyłki — klient poczty pokaże pusty obrazek, treść zostaje.
    console.warn("[email-icons] brak pliku ikony", icon, err instanceof Error ? err.message : err);
  }
  cache.set(icon, content);
  return content;
}

/** Załączniki inline dla ikon użytych w HTML (`cid:ontime-ikona-…`). */
export function inlineEmailIconAttachments(html: string): SmtpAttachment[] {
  return emailIconsUsedIn(html).flatMap((icon) => {
    const content = readIcon(icon);
    if (!content) return [];
    return [
      {
        filename: emailIconFileName(icon),
        content,
        contentType: "image/png",
        cid: emailIconCid(icon),
      },
    ];
  });
}
