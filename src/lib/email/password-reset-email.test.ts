import { describe, expect, it } from "vitest";
import { renderPasswordResetOtpEmail } from "@/lib/email/password-reset-email";

describe("renderPasswordResetOtpEmail", () => {
  it("zawiera kod, czas ważności i ostrzeżenie", () => {
    const { subject, html } = renderPasswordResetOtpEmail({
      recipientName: "Jan Kowalski",
      code: "123456",
      validMinutes: 10,
    });

    expect(subject).toBe("123456 - kod do zmiany hasła w OnTime");
    expect(html).toContain("123456");
    expect(html).toContain("Reset hasła");
    expect(html).toContain("Cześć Jan,");
    expect(html).toContain("10 minut");
    expect(html).toContain("Nie prosiłeś/aś o zmianę?");
    expect(html).toContain("cid:ontime-ikona-haslo");
  });

  it("odmienia minuty", () => {
    const { html } = renderPasswordResetOtpEmail({ recipientName: "", code: "1", validMinutes: 2 });
    expect(html).toContain("2 minuty");
    expect(html).toContain("Ktoś poprosił");
  });
});
