import { beforeEach, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/pool", () => ({ query }));

import { runActionSafely } from "@/lib/actions/action-error";
import { actingUserId } from "@/lib/auth/acting-user";
import { czynnosc, odmowa, opisCzynnosci, wykonajCzynnosc } from "./firma-actions";

const WRITER = { id: "u1", role: "admin" as const, email: "zakupy@example.com" };
const baza = { ilosc: 1 };
const zapisz = vi.fn();
const op = (mail?: true) =>
  czynnosc({
    dzial: "próba", opis: "Zmienia ilość.", mail,
    pola: { ilosc: { typ: "liczba", opis: "ile", calkowita: true, min: 1, max: 9 }, dzien: { typ: "data", opis: "kiedy", opcja: true, czysci: true }, plik: { typ: "plik", opis: "plik", opcja: true } },
    stan: async () => ({ ...baza, notatka: "login: sklep" }),
    zapisz: async (p) => zapisz(p),
  });
let nr = 0;
/** Osobna nazwa na każdą próbę: pamięć „jedno żądanie = jeden zapis” jest wspólna dla procesu. */
const wykonaj = (input: Record<string, unknown>, mail?: true, nazwa = `proba${nr}`) => wykonajCzynnosc(nazwa, op(mail), { zgoda: "Z-1", ...input }, WRITER) as Promise<Record<string, unknown>>;
const odcisk = async (input: Record<string, unknown> = {}, nazwa?: string) => (await wykonaj({ ilosc: 5, sprawdz: true, ...input }, undefined, nazwa)).odcisk;

beforeEach(() => {
  nr++;
  baza.ilosc = 1;
  zapisz.mockReset().mockImplementation(async (p: { ilosc: number }) => {
    baza.ilosc = p.ilosc;
    return { success: true, kto: actingUserId() };
  });
});

it("podgląd niczego nie zapisuje i nie pokazuje loginów z kart", async () => {
  const w = await wykonaj({ ilosc: 5, sprawdz: true });
  expect(w).toMatchObject({ sprawdzone: true, przed: { ilosc: 1 } });
  expect(JSON.stringify(w)).not.toContain("sklep");
  expect(zapisz).not.toHaveBeenCalled();
});

it("zapis idzie z konta osoby, która go włączyła, i oddaje stan przed i po", async () => {
  let kto: string | null = null;
  zapisz.mockImplementation(async (p: { ilosc: number }) => { kto = actingUserId(); baza.ilosc = p.ilosc; return { ok: true }; });
  expect(await wykonaj({ ilosc: 5, odcisk: await odcisk() })).toMatchObject({ przed: { ilosc: 1 }, po: { ilosc: 5 } });
  expect(kto).toBe("u1");
  expect(actingUserId()).toBeNull();
});

it("bez podglądu albo po zmianie w OnTime nic się nie zapisuje", async () => {
  await expect(wykonaj({ ilosc: 5 })).rejects.toMatchObject({ status: 400 });
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk(), zgoda: undefined })).rejects.toMatchObject({ status: 400 });
  const o = await odcisk();
  baza.ilosc = 2;
  await expect(wykonaj({ ilosc: 5, odcisk: o })).rejects.toMatchObject({ status: 409 });
  expect(zapisz).not.toHaveBeenCalled();
});

it("to samo żądanie drugi raz dostaje wynik pierwszego", async () => {
  const o = await odcisk();
  const [a, b] = await Promise.all([wykonaj({ ilosc: 5, odcisk: o }), wykonaj({ ilosc: 5, odcisk: o })]);
  expect(b).toEqual(a);
  expect(await wykonaj({ ilosc: 5, odcisk: o })).toEqual(a);
  expect(zapisz).toHaveBeenCalledTimes(1);
  baza.ilosc = 1; // ktoś cofnął zmianę, a właściciel zgodził się na nią jeszcze raz
  await wykonaj({ ilosc: 5, odcisk: o, zgoda: "Z-2" });
  expect(zapisz).toHaveBeenCalledTimes(2);
});

it("zgoda dotyczy tych pól, tej czynności i tego konta; treść pliku dochodzi dopiero przy zapisie", async () => {
  const o = await odcisk();
  await expect(wykonaj({ ilosc: 6, odcisk: o })).rejects.toMatchObject({ status: 409 });
  await expect(wykonaj({ ilosc: 5, odcisk: o }, undefined, `inna${nr}`)).rejects.toMatchObject({ status: 409 });
  await expect(wykonajCzynnosc(`proba${nr}`, op(), { ilosc: 5, zgoda: "Z-1", odcisk: o }, { ...WRITER, id: "u2" })).rejects.toMatchObject({ status: 409 });
  expect(zapisz).not.toHaveBeenCalled();
  const plik = (tresc: string) => ({ nazwa: "a.pdf", tresc: Buffer.from(tresc).toString("base64") });
  await wykonaj({ ilosc: 5, plik: plik("prawdziwa treść"), odcisk: await odcisk({ plik: plik("podgląd") }) });
  expect(zapisz).toHaveBeenCalledTimes(1);
});

it("wersje plików i zaznaczenia wchodzą do odcisku, a na zewnątrz nie wychodzą", async () => {
  let wersja = "a";
  const c = czynnosc({ dzial: "próba", opis: "x", pola: {}, stan: async () => ({ plik: "faktura.pdf", _wersje: wersja }), zapisz: async () => ({ ok: true }) });
  const w = (await wykonajCzynnosc(`wersje${nr}`, c, { sprawdz: true }, WRITER)) as { przed: object; odcisk: string };
  expect(w.przed).toEqual({ plik: "faktura.pdf" });
  wersja = "b"; // ktoś podmienił plik pod tą samą nazwą
  await expect(wykonajCzynnosc(`wersje${nr}`, c, { odcisk: w.odcisk, zgoda: "Z-1" }, WRITER)).rejects.toMatchObject({ status: 409 });
});

it.each([
  "Mail wysłany, ale nie zapisano statusu", "Mail wyszedł z zakupy@example.com, ale nie zapisał się w historii (x).",
  "Wysyłka nie powiodła się: Połączenie z Gmailem zostało przerwane. Sprawdź „Wysłane” w Gmailu, zanim wyślesz ponownie.", "Sprawdź w Subiekcie, czy ZD powstało.",
])("mogło się stać: %s", async (error) => {
  zapisz.mockResolvedValue({ ok: false, error });
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk() })).rejects.not.toMatchObject({ status: 409 });
});

it("odmowa akcji jest pewna i nie blokuje następnej próby", async () => {
  const o = await odcisk();
  zapisz.mockResolvedValueOnce({ success: false, error: "Brak pliku." });
  await expect(wykonaj({ ilosc: 5, odcisk: o })).rejects.toMatchObject({ status: 409, message: "Brak pliku." });
  expect(await wykonaj({ ilosc: 5, odcisk: o })).toMatchObject({ po: { ilosc: 5 } });
});

it("odmowa z runActionSafely (actionError) nie wychodzi jako zapis", async () => {
  const odmow = () => runActionSafely(async () => { throw new Error("Towar jest na stanie."); });
  const o = await odcisk();
  zapisz.mockImplementationOnce(odmow);
  await expect(wykonaj({ ilosc: 5, odcisk: o })).rejects.toMatchObject({ status: 409, message: "Towar jest na stanie." });
  expect(await wykonaj({ ilosc: 5, odcisk: o })).toMatchObject({ po: { ilosc: 5 } }); // odmowa nie blokuje ponowienia
  // część zdążyła się zapisać albo mógł wyjść mail: wynik niepewny, nie odmowa
  baza.ilosc = 1;
  zapisz.mockImplementation(async () => { baza.ilosc = 3; return odmow(); });
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk({}, `ae-czesc${nr}`) }, undefined, `ae-czesc${nr}`)).rejects.not.toMatchObject({ status: 409 });
  zapisz.mockImplementation(odmow);
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk({}, `ae-mail${nr}`) }, true, `ae-mail${nr}`)).rejects.not.toMatchObject({ status: 409 });
});

it("wyjątek: gdy stan się nie zmienił, to odmowa; gdy się zmienił albo mógł wyjść mail, wynik jest niepewny", async () => {
  const blad = new Error("coś poszło nie tak");
  zapisz.mockRejectedValue(blad);
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk() })).rejects.toMatchObject({ status: 409 });
  await expect(wykonaj({ ilosc: 5, odcisk: await odcisk({}, `mail${nr}`) }, true, `mail${nr}`)).rejects.toBe(blad);
  const o = await odcisk({}, `czesc${nr}`);
  zapisz.mockImplementation(async () => { baza.ilosc = 3; throw blad; });
  await expect(wykonaj({ ilosc: 5, odcisk: o }, undefined, `czesc${nr}`)).rejects.toBe(blad);
});

it.each([
  [{}, /Brak pola „ilosc”/], [{ ilosc: "5" }, /liczba całkowita/], [{ ilosc: 2.5 }, /liczba całkowita/], [{ ilosc: 10 }, /od 1 do 9/], [{ ilosc: Number.NaN }, /liczba/], [{ ilosc: null }, /liczba/],
  [{ ilosc: 1, dzien: "2027-02-30" }, /RRRR-MM-DD/], [{ ilosc: 1, dzien: "jutro" }, /RRRR-MM-DD/], [{ ilosc: 1, dzien: 5 }, /kiedy/], [{ ilosc: 1, rola: "admin" }, /Nie ma pola: rola/], [{ ilosc: 1, plik: { nazwa: "a.pdf" } }, /base64/], [{ ilosc: 1, plik: "a" }, /base64/],
])("złe dane %j", async (input, tekst) => {
  await expect(wykonaj({ ...input, sprawdz: true })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(tekst) });
});

it("null czyści tylko tam, gdzie wolno", async () => {
  await wykonaj({ ilosc: 5, dzien: null, plik: null, odcisk: await odcisk({ dzien: null }) });
  expect(zapisz).toHaveBeenCalledWith({ ilosc: 5, dzien: null });
});

it.each([
  [{ success: true }, null], [{ ok: true, error: "tylko mail nie wyszedł" }, null], [undefined, null], [{ results: [] }, null], [{ success: true, emailError: "x" }, null],
  [{ error: "Nie da się" }, "Nie da się"], [{ ok: false, message: "Zajęte" }, "Zajęte"], [{ ok: false, feedback: { message: "Subiekt nie działa" } }, "Subiekt nie działa"], [{ success: false }, "OnTime odmówił zapisu."],
])("odmowa akcji %j", (w, tekst) => expect(odmowa(w)).toBe(tekst));

it("spis dla firmy AI mówi, jakie pola podać", () => {
  expect(opisCzynnosci({ proba: op(true) })).toMatchObject({ proba: { mail: true, pola: { ilosc: { typ: "liczba" }, dzien: { opcja: true, null: "czyści" } } } });
});
