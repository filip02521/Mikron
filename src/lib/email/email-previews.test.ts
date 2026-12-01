import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { buildEmailPreviews } from "@/lib/email/email-preview-fixtures";
import {
  EMAIL_ICONS,
  emailIconFileName,
  emailIconsUsedIn,
  replaceEmailIconCids,
} from "@/lib/email/email-icons";
import { inlineEmailIconAttachments } from "@/lib/email/email-icon-attachments";
import { htmlToPlainText } from "@/lib/email/html-to-text";

describe("maile systemowe - wszystkie rodzaje", () => {
  const previews = buildEmailPreviews();

  it("każdy rodzaj się renderuje: temat, nagłówek, ikona, stopka", () => {
    expect(previews.length).toBeGreaterThanOrEqual(13);
    for (const p of previews) {
      expect(p.subject.length, p.id).toBeGreaterThan(5);
      expect(p.subject.length, p.id).toBeLessThanOrEqual(80);
      expect(p.html, p.id).toContain("<h1");
      expect(p.html, p.id).toContain("To wiadomość automatyczna");
      expect(emailIconsUsedIn(p.html), p.id).toHaveLength(1);
    }
  });

  it("tematy różnych rodzajów są różne", () => {
    const kinds = new Set(previews.map((p) => p.subject.split(":")[0]));
    expect(kinds.size).toBeGreaterThanOrEqual(9);
  });

  it("każda ikona ma plik w public/email-icons", () => {
    for (const icon of EMAIL_ICONS) {
      const path = join(process.cwd(), "public", "email-icons", emailIconFileName(icon));
      expect(existsSync(path), path).toBe(true);
      // PNG: sygnatura pliku.
      expect(readFileSync(path).subarray(1, 4).toString()).toBe("PNG");
    }
  });

  it("ikony idą jako załączniki inline z cid", () => {
    const html = previews.find((p) => p.id === "anulowanie")!.html;
    const attachments = inlineEmailIconAttachments(html);
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      cid: "ontime-ikona-anulowano",
      contentType: "image/png",
      filename: "anulowano.png",
    });
  });

  it("podgląd podmienia cid na adres pliku", () => {
    const html = '<img src="cid:ontime-ikona-tablica"><img src="cid:inny">';
    expect(replaceEmailIconCids(html, (i) => `/email-icons/${i}.png`)).toBe(
      '<img src="/email-icons/tablica.png"><img src="cid:inny">'
    );
  });

  it("wersja tekstowa ma treść, linki i nie ma HTML", () => {
    const html = previews.find((p) => p.id === "dostawa-1-pozycja")!.html;
    const text = htmlToPlainText(html);
    expect(text).toContain("Twój towar czeka na regale");
    expect(text).toContain("Co teraz zrobić");
    expect(text).toMatch(/Otwórz pozycję w OnTime → \(https?:\/\/[^)]+\/moje\?focusOrders=/);
    expect(text).not.toMatch(/<[a-z]/i);
    expect(text).not.toContain("&nbsp;");
    expect(text).not.toContain("@media");
  });
});
