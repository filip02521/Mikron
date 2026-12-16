import { describe, expect, it } from "vitest";
import { buildSupplierContactUi, zdOrderGoesByMail } from "./supplier-contact";

describe("buildSupplierContactUi", () => {
  it("mail - adres + email do kopiowania z badge", () => {
    const ui = buildSupplierContactUi("MAILOWO", "zamowienia@dostawca.pl");
    expect(ui.contactLink).toEqual({
      kind: "mailto",
      href: "mailto:zamowienia@dostawca.pl",
      label: "zamowienia@dostawca.pl",
    });
    expect(ui.email).toBe("zamowienia@dostawca.pl");
  });

  it("telefon - link tel:", () => {
    const ui = buildSupplierContactUi("TELEFONICZNIE", "+48 22 123 45 67");
    expect(ui.contactLink?.kind).toBe("tel");
    expect(ui.contactLink?.href).toMatch(/^tel:/);
  });

  it("internet - link www", () => {
    const ui = buildSupplierContactUi("PRZEZ INTERNET", "https://sklep.example.com");
    expect(ui.contactLink).toMatchObject({
      kind: "url",
      href: "https://sklep.example.com",
    });
  });

  it("internet - www bez protokołu", () => {
    const ui = buildSupplierContactUi("PRZEZ INTERNET", "www.sklep.example.com");
    expect(ui.contactLink).toMatchObject({
      kind: "url",
      href: "https://www.sklep.example.com",
      label: "www.sklep.example.com",
    });
  });

  it("internet - domena bez www", () => {
    const ui = buildSupplierContactUi("PRZEZ INTERNET", "sklep.example.com/zamowienia");
    expect(ui.contactLink?.kind).toBe("url");
    expect(ui.contactLink?.href).toContain("sklep.example.com");
  });

  it("bez kontaktu zwraca null", () => {
    const ui = buildSupplierContactUi("MAILOWO", "");
    expect(ui.contactLink).toBeNull();
    expect(ui.email).toBeNull();
    expect(ui.copyText).toBeNull();
  });

  it("MAILOWO + URL - nie linkuje strony przy odznace mail", () => {
    const ui = buildSupplierContactUi("MAILOWO", "https://sklep.example.com");
    expect(ui.contactLink).toBeNull();
    expect(ui.copyText).toBe("https://sklep.example.com");
  });

  it("telefon w extra_info gdy mails puste", () => {
    const ui = buildSupplierContactUi("TELEFONICZNIE", "", "tel. +48 501 234 567");
    expect(ui.contactLink?.kind).toBe("tel");
  });

  it("telefon w extra_info mimo e-maila w mails", () => {
    const ui = buildSupplierContactUi(
      "TELEFONICZNIE",
      "biuro@dostawca.pl",
      "tel. +48 501 234 567"
    );
    expect(ui.contactLink?.kind).toBe("tel");
    expect(ui.contactLink?.href).toMatch(/^tel:/);
  });

  it("telefon obok e-maila w jednym polu", () => {
    const ui = buildSupplierContactUi(
      "TELEFONICZNIE",
      "biuro@dostawca.pl, 501 234 567"
    );
    expect(ui.contactLink?.kind).toBe("tel");
  });
});

describe("zdOrderGoesByMail", () => {
  it("karta „Przez internet” i „Telefonicznie” — bez maila z OnTime; mail i nieokreślone — mail", () => {
    expect(zdOrderGoesByMail(buildSupplierContactUi("PRZEZ INTERNET", "biuro@example.com", "sklep.example.com").methodKind)).toBe(false);
    expect(zdOrderGoesByMail(buildSupplierContactUi("TELEFONICZNIE", "biuro@example.com").methodKind)).toBe(false);
    expect(zdOrderGoesByMail(buildSupplierContactUi("MAILOWO", "biuro@example.com").methodKind)).toBe(true);
    expect(zdOrderGoesByMail(buildSupplierContactUi("", "biuro@example.com").methodKind)).toBe(true);
  });
});
