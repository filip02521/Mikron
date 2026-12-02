/**
 * Gmail użytkownika (OAuth, aplikacja „Internal” w Google Workspace Mikranu).
 * `gmail.send` — wysyłka (ląduje w „Wysłanych” nadawcy); `gmail.readonly` — odczyt maili od adresów /
 * domen z kart dostawców i zwrotów (Poczta dostawców, `supplier-mail/sync.ts`) oraz wątków wysłanych ZD.
 * Handlowiec łączy skrzynkę tylko do odczytu (cel `read`): lista maili z ostatnich dni na „ZK z maila”, treść
 * otwieranego maila. Nic nie wysyła i niczego nie zapisuje w skrzynce.
 *
 * Env: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_TOKEN_KEY
 * (32 bajty base64 — klucz AES do refresh tokenów w bazie: `openssl rand -base64 32`).
 * Przekierowanie: `${NEXT_PUBLIC_APP_URL}/api/google/callback` (musi być HTTPS).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { getAppUrl } from "@/lib/env/app-config";

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
/** `send` — zakupy (wysyłka ZD, odprawy, odczyt odpowiedzi); `read` — handlowiec (ZK z maila). */
export type GmailConnectPurpose = "send" | "read";
const SCOPES: Record<GmailConnectPurpose, string[]> = {
  send: ["openid", "email", GMAIL_SEND_SCOPE, GMAIL_READ_SCOPE],
  read: ["openid", "email", GMAIL_READ_SCOPE],
};
const API_URL = "https://gmail.googleapis.com/gmail/v1/users/me";

/** Połączenie sprzed odczytu odpowiedzi (albo bez tej zgody) — trzeba połączyć ponownie. */
export function scopeCanReadReplies(scope: string | null | undefined): boolean {
  return String(scope ?? "").split(" ").includes(GMAIL_READ_SCOPE);
}

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
/** Endpoint uploadu (message/rfc822): do 35 MB — JSON z `raw` ma dużo niższy limit, a odprawa wysyła do 18 MB załączników. */
const SEND_URL = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media";
const TIMEOUT_MS = 20_000;

export type GmailOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokenKey: Buffer;
};

/** null = funkcja wyłączona (brak konfiguracji) — UI nie pokazuje „Połącz z Gmailem”. */
export function getGmailOAuthConfig(env: NodeJS.ProcessEnv = process.env): GmailOAuthConfig | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const keyRaw = env.GOOGLE_OAUTH_TOKEN_KEY?.trim();
  if (!clientId || !clientSecret || !keyRaw) return null;
  const tokenKey = Buffer.from(keyRaw, "base64");
  if (tokenKey.length !== 32) return null;
  return { clientId, clientSecret, redirectUri: `${getAppUrl()}/api/google/callback`, tokenKey };
}

export class GmailReconnectRequiredError extends Error {
  constructor() {
    super("Połączenie z Gmailem wygasło lub zostało cofnięte — połącz konto ponownie.");
    this.name = "GmailReconnectRequiredError";
  }
}

// ─── Szyfrowanie refresh tokenu ───────────────────────────────────────────

export function encryptToken(key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptToken(key: Buffer, enc: string): string {
  const [v, iv, tag, ct] = enc.split(":");
  if (v !== "v1" || !iv || !tag || !ct) throw new GmailReconnectRequiredError();
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"), { authTagLength: 16 });
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
  } catch {
    // Zmieniony GOOGLE_OAUTH_TOKEN_KEY albo uszkodzony wiersz — jedyne wyjście to połączyć konto ponownie.
    throw new GmailReconnectRequiredError();
  }
}

// ─── OAuth ────────────────────────────────────────────────────────────────

export function buildGmailAuthUrl(
  cfg: GmailOAuthConfig,
  state: string,
  loginHint?: string,
  purpose: GmailConnectPurpose = "send"
): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: SCOPES[purpose].join(" "),
    // offline + consent: Google zawsze oddaje refresh token (także przy ponownym łączeniu).
    access_type: "offline",
    prompt: "consent",
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  return url.toString();
}

/**
 * E-mail z id_token. Token przychodzi bezpośrednio z endpointu Google po TLS,
 * więc wg OpenID Connect (3.1.3.7) wystarczy odczyt bez weryfikacji podpisu.
 */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: unknown;
      email_verified?: unknown;
    };
    if (typeof claims.email !== "string" || claims.email_verified === false) return null;
    return claims.email.trim().toLowerCase();
  } catch {
    return null;
  }
}

async function postForm(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

export async function exchangeGmailCode(
  cfg: GmailOAuthConfig,
  code: string,
  purpose: GmailConnectPurpose = "send"
): Promise<{ refreshToken: string; email: string; scope: string }> {
  const res = await postForm(TOKEN_URL, {
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: "authorization_code",
  });
  const json = (await res.json().catch(() => ({}))) as {
    refresh_token?: string;
    id_token?: string;
    scope?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(`Google odrzucił logowanie (${json.error ?? res.status}).`);
  const email = emailFromIdToken(json.id_token);
  const scope = json.scope ?? "";
  if (!json.refresh_token || !email) throw new Error("Google nie zwrócił danych konta — spróbuj ponownie.");
  if (purpose === "send" && !scope.split(" ").includes(GMAIL_SEND_SCOPE)) {
    throw new Error("Bez zgody na wysyłanie e-maili OnTime nie może wysyłać z Gmaila. Połącz ponownie i zaznacz zgodę.");
  }
  if (purpose === "read" && !scope.split(" ").includes(GMAIL_READ_SCOPE)) {
    throw new Error("Bez zgody na odczyt poczty OnTime nie pokaże Twoich maili. Połącz ponownie i zaznacz zgodę.");
  }
  return { refreshToken: json.refresh_token, email, scope };
}

/** Tokeny dostępu żyją ~1 h — bez pamięci każde otwarcie karty, załącznik i synchronizacja pytały Google od nowa. */
const accessTokens = new Map<string, { token: string; expiresAt: number }>();

export async function gmailAccessToken(cfg: GmailOAuthConfig, refreshToken: string): Promise<string> {
  const key = createHash("sha256").update(refreshToken).digest("hex");
  const hit = accessTokens.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.token;
  const token = await requestGmailAccessToken(cfg, refreshToken);
  for (const [k, v] of accessTokens) if (v.expiresAt <= Date.now()) accessTokens.delete(k);
  accessTokens.set(key, { token: token.accessToken, expiresAt: Date.now() + (token.expiresIn - 120) * 1000 });
  return token.accessToken;
}

async function requestGmailAccessToken(
  cfg: GmailOAuthConfig,
  refreshToken: string
): Promise<{ accessToken: string; expiresIn: number }> {
  const res = await postForm(TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: "refresh_token",
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (json.error === "invalid_grant") throw new GmailReconnectRequiredError();
  if (!res.ok || !json.access_token) throw new Error(`Google nie wydał tokenu (${json.error ?? res.status}).`);
  return { accessToken: json.access_token, expiresIn: Number(json.expires_in) || 3600 };
}

/** Cofnięcie zgody w Google — błąd nie blokuje odłączenia w OnTime. */
export async function revokeGmailToken(token: string): Promise<void> {
  await postForm(REVOKE_URL, { token }).catch(() => undefined);
}

// ─── Wiadomość ────────────────────────────────────────────────────────────

export type GmailAttachment = { filename: string; content: Buffer; contentType?: string };

export type GmailMessageInput = {
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: GmailAttachment[];
  /** Odpowiedź: Message-ID wiadomości, na którą odpowiadamy (In-Reply-To + References). */
  inReplyTo?: string;
  /** Łańcuch References wiadomości, na którą odpowiadamy — wątek w programie odbiorcy się nie rozpada. */
  references?: string[];
  /** Własny Message-ID — po zerwanym połączeniu da się sprawdzić w „Wysłanych”, czy mail poszedł. */
  messageId?: string;
};

/** MIME (RFC 5322) przez nodemailer — ten sam składacz co przy SMTP, bez wysyłki. */
export async function buildMimeMessage(input: GmailMessageInput): Promise<Buffer> {
  const info = await nodemailer
    .createTransport({ streamTransport: true, buffer: true, newline: "windows" })
    .sendMail({
      from: input.from,
      to: input.to,
      cc: input.cc?.length ? input.cc : undefined,
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
      ...(input.messageId ? { messageId: input.messageId } : {}),
      ...(input.inReplyTo
        ? { inReplyTo: input.inReplyTo, references: [...new Set([...(input.references ?? []), input.inReplyTo])] }
        : {}),
    });
  return info.message as Buffer;
}

type GmailSendResponse = {
  id?: string;
  threadId?: string;
  error?: { message?: string; status?: string; errors?: { reason?: string }[] };
};

const RATE_LIMIT_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);
const SEND_ATTEMPTS = 3;
const RETRY_AFTER_MAX_MS = 10_000;

/**
 * Limit „Units per minute per user” Google zwraca też przy pojedynczej wysyłce (najczęściej
 * pierwsza po świeżym tokenie) — wiadomość wtedy nie wyszła, więc ponowienie nie zdubluje maila.
 */
function isRateLimited(status: number, json: GmailSendResponse): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return (
    (json.error?.errors ?? []).some((e) => e.reason && RATE_LIMIT_REASONS.has(e.reason)) ||
    /quota|rate ?limit/i.test(json.error?.message ?? "")
  );
}

function retryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, RETRY_AFTER_MAX_MS);
  return 1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
}

type GmailSendOpts = { sleep?: (ms: number) => Promise<void> };

/** POST wysyłki z ponowieniem tylko przy limicie — przy 5xx mail mógł już wyjść (inaczej niż odczyty). */
async function postGmailSend(
  accessToken: string,
  url: string,
  contentType: string,
  body: Uint8Array<ArrayBuffer>,
  errorPrefix: string,
  opts: GmailSendOpts
): Promise<{ id: string; threadId: string | null }> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": contentType },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS * 3),
    });
    const json = (await res.json().catch(() => ({}))) as GmailSendResponse;
    if (res.status === 401) throw new GmailReconnectRequiredError();
    if (res.ok && json.id) return { id: json.id, threadId: json.threadId ?? null };
    if (attempt < SEND_ATTEMPTS && isRateLimited(res.status, json)) {
      await sleep(retryDelayMs(res, attempt));
      continue;
    }
    throw new Error(`${errorPrefix}: ${json.error?.message ?? res.status}`);
  }
}

export async function sendGmailRaw(
  accessToken: string,
  mime: Buffer,
  opts: GmailSendOpts = {}
): Promise<{ id: string; threadId: string | null }> {
  return postGmailSend(accessToken, SEND_URL, "message/rfc822", new Uint8Array(mime), "Gmail nie wysłał wiadomości", opts);
}

/** Błąd po stronie połączenia (limit czasu, zerwanie) — Gmail mógł już wysłać wiadomość. */
export function isGmailTransportError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || e.name === "TypeError");
}

/** Wiadomość w skrzynce po naszym Message-ID (wymaga gmail.readonly). null = nie ma albo brak zgody na odczyt. */
export async function findGmailMessageByRfcId(
  accessToken: string,
  rfcMessageId: string
): Promise<{ id: string; threadId: string | null } | null> {
  const q = `rfc822msgid:${rfcMessageId.replace(/^<|>$/g, "")} in:sent`;
  let ids: string[] = [];
  // Wyszukiwarka Gmaila indeksuje świeżą wiadomość z opóźnieniem — kilka prób zamiast jednej.
  for (const wait of [0, 3_000, 8_000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    ids = await listGmailMessageIds(accessToken, q, 1).catch(() => []);
    if (ids[0]) break;
  }
  if (!ids[0]) return null;
  return { id: ids[0], threadId: await getGmailThreadId(accessToken, ids[0]).catch(() => null) };
}

// ─── Odpowiedzi w wątku wysłanej wiadomości ───────────────────────────────

/**
 * Rodzaj wiadomości w wątku: odpowiedź dostawcy, autoodpowiedź (urlop, „out of office”),
 * zwrot (mail nie doszedł) albo odpowiedź kogoś z Mikranu (np. z DW). Tylko `supplier` zamyka czekanie.
 */
export type GmailReplyKind = "supplier" | "auto" | "bounce" | "internal";

export type GmailReply = {
  id: string;
  kind: GmailReplyKind;
  from: string;
  /** ISO. */
  at: string;
  snippet: string;
  attachments: string[];
  /** Pełna treść bez cytatu — tylko gdy pobrano z `withText`. */
  text?: string;
  /** Załączniki PDF do pobrania (tylko z `withText`). */
  pdfs?: GmailPdfRef[];
  /** Wszystkie załączniki z typem i rozmiarem (tylko z `withText`) — do dołączenia w odpowiedzi na tablicy. */
  files?: Array<{ filename: string; size: number; mimeType: string }>;
};

export type GmailPdfRef = { filename: string; attachmentId: string; size: number };

type GmailPart = {
  filename?: string;
  mimeType?: string;
  headers?: GmailHeaders;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
};
export type GmailThreadMessage = {
  id: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: GmailPart & { headers?: GmailHeaders };
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  euro: "€",
  laquo: "«",
  raquo: "»",
  bdquo: "„",
  rdquo: "”",
};

/** Encje HTML: nazwane podstawowe i numeryczne (&#39;, &#8217;, &#x2013;), także podwójnie zakodowane (&amp;#243;). */
export function decodeEntities(s: string): string {
  const once = decodeEntitiesOnce(s);
  return once !== s && /&(#x[0-9a-f]+|#\d+|[a-z]+);/i.test(once) ? decodeEntitiesOnce(once) : once;
}

function decodeEntitiesOnce(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

type GmailHeaders = Array<{ name: string; value: string }>;

function header(headers: GmailHeaders | undefined, name: string): string {
  return headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

const INTERNAL_FROM_RE = /@(?:[a-z0-9-]+\.)*mikran\.(?:pl|com)\b/i;
const AUTO_SUBJECT_RE =
  /^\s*(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|automatische antwort|out of (?:the )?office|abwesenheit|odpowied[zź] automatyczna|autoodpowied[zź]|nieobecno[sś][cć]|r[ée]ponse automatique)/i;

/**
 * Potwierdzenie odbioru z systemu zgłoszeń (Thulium, Zendesk, Freshdesk…) — bez nagłówków RFC 3834,
 * więc tylko po treści. Nie jest odpowiedzią: czekanie na dostawcę trwa dalej.
 */
const ACK_SNIPPET_RE =
  /potwierdzamy,? (?:że|iż) (?:Pa[ńn]stwa |Twoja )?wiadomo[śs][ćc] dotar|wiadomo[śs][ćc] (?:zosta[łl]a )?(?:przyj[ęe]ta|zarejestrowana)|zg[łl]oszenie (?:zosta[łl]o )?(?:przyj[ęe]te|zarejestrowane)|we(?: have|'ve) received your (?:message|e-?mail|request|inquiry|enquiry)|your (?:message|request|ticket|inquiry) has been (?:received|logged)|this is an automated (?:message|response|reply|confirmation)|wir haben ihre (?:nachricht|anfrage|e-?mail) erhalten|ihre (?:nachricht|anfrage) (?:ist|wurde) (?:bei uns )?eingegangen|abbiamo ricevuto (?:la sua|il suo|la vostra)/i;

/** Zwrot / autoodpowiedź / ktoś z Mikranu / dostawca — po nagłówkach (RFC 3834), temacie i potwierdzeniu odbioru w treści. */
export function classifyReply(headers: GmailHeaders | undefined, snippet = ""): GmailReplyKind {
  const from = header(headers, "From");
  const contentType = header(headers, "Content-Type");
  if (/mailer-daemon|postmaster/i.test(from) || /report-type="?delivery-status/i.test(contentType)) return "bounce";
  const autoSubmitted = header(headers, "Auto-Submitted").trim().toLowerCase();
  if (
    (autoSubmitted && autoSubmitted !== "no") ||
    header(headers, "X-Autoreply") ||
    header(headers, "X-Autorespond") ||
    /^auto_reply$/i.test(header(headers, "Precedence").trim()) ||
    AUTO_SUBJECT_RE.test(header(headers, "Subject")) ||
    ACK_SNIPPET_RE.test(snippet.slice(0, 300))
  ) {
    return "auto";
  }
  if (INTERNAL_FROM_RE.test(from)) return "internal";
  return "supplier";
}

/**
 * Początek nagłówka cytatu: „Dnia …”, „On …”, „Am …”, „Le …” albo data z polskiego Gmaila
 * („śr., 7 paź 2026 o 21:19 …”), zakończone „napisał(a)” / „wrote” / „schrieb” / „a écrit”.
 */
const QUOTE_LEAD = String.raw`(?:(?:Dnia|W dniu|On|Am|Le)\s|(?:pon|wt|śr|czw|pt|sob|niedz|niedz\.)\.?,\s\d{1,2}\s\S+\s\d{4}\s)`;
const QUOTE_HEADER = new RegExp(`\\s${QUOTE_LEAD}.{0,120}?(?:napisał|wrote|schrieb|a écrit)[\\s\\S]*$`);

/** Gmail zwraca snippet z encjami HTML (&#39;, &amp;…); cytat naszej wiadomości odcinamy. */
function decodeSnippet(s: string): string {
  return decodeEntities(s).replace(QUOTE_HEADER, "").trim();
}

function attachmentNames(part: GmailPart | undefined): string[] {
  if (!part) return [];
  return [...(part.filename ? [part.filename] : []), ...(part.parts ?? []).flatMap(attachmentNames)];
}

/**
 * Odpowiedzi = wiadomości wątku po naszej wysyłce, których nie wysłaliśmy sami (bez etykiety SENT)
 * i które nie są szkicem. Najnowsze na końcu.
 */
export function repliesFromThread(
  messages: GmailThreadMessage[],
  sentMessageId: string,
  opts: { withText?: boolean } = {}
): GmailReply[] {
  const sent = messages.find((m) => m.id === sentMessageId);
  const after = Number(sent?.internalDate ?? 0);
  return messages
    .filter((m) => {
      const labels = m.labelIds ?? [];
      return m.id !== sentMessageId && !labels.includes("SENT") && !labels.includes("DRAFT");
    })
    .filter((m) => Number(m.internalDate ?? 0) > after)
    .sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0))
    .map((m) => ({
      id: m.id,
      kind: classifyReply(m.payload?.headers, decodeSnippet(m.snippet ?? "")),
      from: header(m.payload?.headers, "From"),
      at: new Date(Number(m.internalDate ?? 0)).toISOString(),
      snippet: decodeSnippet(m.snippet ?? ""),
      attachments: attachmentNames(m.payload),
      ...(opts.withText
        ? {
            text: stripQuotedReply(messagePlainText(m.payload)),
            pdfs: pdfAttachmentRefs(m.payload),
            // Bez attachmentId — Gmail zmienia je przy każdym odczycie; plik wskazuje nazwa.
            files: attachmentRefs(m.payload).map(({ filename, size, mimeType }) => ({ filename, size, mimeType })),
          }
        : {}),
    }));
}

/** Limit Gmaila (zapytania na minutę na użytkownika) i chwilowe 5xx — ponów zamiast gubić wiadomość. */
const RETRY_DELAYS_MS = [2_000, 8_000, 20_000];
/** Limit „na minutę” w tle (synchronizacja) — czekamy, aż minuta się zwolni. */
const BACKGROUND_QUOTA_RETRY_MS = [15_000, 30_000, 60_000];

export function isGmailRetryable(status: number, message: string): boolean {
  return status === 429 || status >= 500 || (status === 403 && /quota|rate ?limit/i.test(message));
}

export function isGmailQuotaMessage(message: string): boolean {
  return /quota|rate ?limit|per minute/i.test(message);
}

/** Gmail odrzucił odczyt z powodu limitu na minutę — komunikat dla ludzi, a UI może ponowić za chwilę. */
export class GmailRateLimitedError extends Error {
  constructor() {
    super("Gmail chwilowo ogranicza odczyty z tej skrzynki (limit na minutę) - spróbuj ponownie za minutę.");
    this.name = "GmailRateLimitedError";
  }
}

// ─── Budżet zapytań na skrzynkę ───────────────────────────────────────────
// Gmail liczy „koszt” zapytań na użytkownika na minutę (ok. 15 000 jednostek). Synchronizacja w tle
// (Poczta dostawców, maile DHL) potrafi zjeść cały limit — wtedy tablica i karta dostawcy, czytające
// tę samą skrzynkę, dostają błąd. Tło ma niższy pułap i czeka; odczyt na żywo ma zapas.

const gmailBackground = new AsyncLocalStorage<true>();

/** Zapytania Gmaila wewnątrz `fn` to praca w tle — ustępują odczytom, które czeka człowiek. */
export function runAsGmailBackground<T>(fn: () => Promise<T>): Promise<T> {
  return gmailBackground.run(true, fn);
}

const QUOTA_WINDOW_MS = 60_000;
const BACKGROUND_UNITS_PER_MINUTE = 9_000;
const INTERACTIVE_UNITS_PER_MINUTE = 14_000;
const quotaUsage = new Map<string, Array<{ at: number; units: number }>>();

/** Koszt wg dokumentacji Gmail API: threads.get 10, messages.get / list / attachments 5. */
function gmailQueryCost(path: string): number {
  return path.startsWith("/threads/") ? 10 : 5;
}

async function reserveGmailQuota(accessToken: string, units: number): Promise<void> {
  const limit = gmailBackground.getStore() ? BACKGROUND_UNITS_PER_MINUTE : INTERACTIVE_UNITS_PER_MINUTE;
  const key = createHash("sha256").update(accessToken).digest("hex");
  for (;;) {
    const now = Date.now();
    const recent = (quotaUsage.get(key) ?? []).filter((u) => now - u.at < QUOTA_WINDOW_MS);
    const used = recent.reduce((n, u) => n + u.units, 0);
    if (used + units <= limit || !recent.length) {
      recent.push({ at: now, units });
      quotaUsage.set(key, recent);
      // Stare klucze (wygasłe tokeny) nie rosną bez końca.
      if (quotaUsage.size > 200) for (const [k, v] of quotaUsage) if (!v.some((u) => now - u.at < QUOTA_WINDOW_MS)) quotaUsage.delete(k);
      return;
    }
    // Czekamy, aż najstarszy wpis wypadnie z okna minuty.
    await new Promise((r) => setTimeout(r, Math.max(250, QUOTA_WINDOW_MS - (now - recent[0]!.at) + 50)));
  }
}

function retryDelay(attempt: number, retryAfter?: string | null, quota = false): number | undefined {
  // Odczyt na żywo przy limicie na minutę: jedna szybka próba, potem komunikat (UI ponowi za minutę) —
  // zamiast trzymać człowieka pół minuty na kręcącym się kółku.
  if (quota && !gmailBackground.getStore() && attempt > 0) return undefined;
  const base = (quota && gmailBackground.getStore() ? BACKGROUND_QUOTA_RETRY_MS : RETRY_DELAYS_MS)[attempt];
  if (base == null) return undefined;
  const asked = Number(retryAfter) * 1000;
  // Rozrzut — równoległe odczyty po limicie nie uderzają znowu w tej samej chwili.
  return Math.max(base * (0.5 + Math.random()), Number.isFinite(asked) ? Math.min(asked, 60_000) : 0);
}

async function gmailGet<T>(accessToken: string, path: string): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    await reserveGmailQuota(accessToken, gmailQueryCost(path));
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      // Zerwane połączenie / limit czasu przy odczycie — ponawiamy jak 5xx.
      const delay = isGmailTransportError(e) ? retryDelay(attempt) : undefined;
      if (delay == null) throw e;
      await new Promise((r) => setTimeout(r, delay));
      continue;
    }
    if (res.status === 404) return null;
    if (res.status === 401) {
      accessTokens.clear();
      throw new GmailReconnectRequiredError();
    }
    const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    const message = json.error?.message ?? "";
    const delay = retryDelay(attempt, res.headers.get("Retry-After"), isGmailQuotaMessage(message));
    if (!res.ok && delay != null && isGmailRetryable(res.status, message)) {
      await new Promise((r) => setTimeout(r, delay));
      continue;
    }
    return gmailResult(res, json);
  }
}

function gmailResult<T>(res: Response, json: T & { error?: { message?: string } }): T {
  // 403 „insufficient scopes” — zgoda tylko na wysyłkę; trzeba połączyć ponownie z odczytem.
  if (res.status === 403 && /scope/i.test(json.error?.message ?? "") && !isGmailQuotaMessage(json.error?.message ?? "")) {
    throw new GmailReconnectRequiredError();
  }
  if ((res.status === 429 || res.status === 403) && isGmailQuotaMessage(json.error?.message ?? "")) {
    throw new GmailRateLimitedError();
  }
  if (!res.ok) throw new Error(`Gmail nie oddał wiadomości: ${json.error?.message ?? res.status}`);
  return json;
}

/** Wątek wysłanej wiadomości i odpowiedzi w nim. null = wiadomość usunięta ze skrzynki. */
export async function fetchGmailReplies(
  accessToken: string,
  messageId: string,
  /** threadId — wątek zapisany przy wysyłce; bez niego najpierw odczyt wiadomości (stare wysyłki). */
  opts: { withText?: boolean; threadId?: string | null } = {}
): Promise<{ threadId: string; replies: GmailReply[] } | null> {
  const threadId = opts.threadId || (await getGmailThreadId(accessToken, messageId));
  if (!threadId) return null;
  // Z treścią: drzewo MIME do 4 poziomów (multipart/mixed → alternative → text/plain).
  const part = "filename,mimeType,headers,body(data,attachmentId,size)";
  const fields = opts.withText
    ? `messages(id,labelIds,internalDate,snippet,payload(${part},headers,parts(${part},parts(${part},parts(${part})))))`
    : "messages(id,labelIds,internalDate,snippet,payload(filename,headers,parts(filename,parts(filename))))";
  const thread = await gmailGet<{ messages?: GmailThreadMessage[] }>(
    accessToken,
    `/threads/${encodeURIComponent(threadId)}?format=full&fields=${encodeURIComponent(fields)}`
  );
  if (!thread) return null;
  return { threadId, replies: repliesFromThread(thread.messages ?? [], messageId, opts) };
}

// ─── Pełna treść odpowiedzi (bez cytatu naszej wiadomości) ────────────────

const MAX_REPLY_TEXT = 6000;

/** Kodowanie z Content-Type części; sklepy i starsze systemy wysyłają ISO-8859-2 / windows-1250 — jako UTF-8 to „?” zamiast ł, ś, ć. */
function partCharset(part: GmailPart | undefined): string {
  const m = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(header(part?.headers, "Content-Type"));
  return m?.[1]?.toLowerCase() ?? "utf-8";
}

function decodeBase64Url(data: string, charset = "utf-8"): string {
  const bytes = Buffer.from(data, "base64url");
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/** Usuwa znaczniki do skutku — zagnieżdżone / sklejone („<scr<script>ipt>”) nie zostają w tekście. */
function stripTags(s: string): string {
  let prev: string;
  do {
    prev = s;
    s = s.replace(/<[^<>]*>/g, "");
  } while (s !== prev);
  return s;
}

/**
 * HTML maila → zwykły tekst (bez skryptów i stylów; akapity i <br> jako nowe linie). Wynik jest tylko
 * tekstem (React go escapuje), ale znaczniki usuwamy też po zamianie encji — „&lt;script&gt;” nie wraca.
 */
function htmlToText(html: string): string {
  let text = html;
  for (const tag of ["script", "style", "blockquote"]) text = removeElements(text, tag);
  // Granica bloku (otwarcie i zamknięcie) to jedna nowa linia; pustą linię daje tylko jawne <br>.
  // Komórki tabeli zostają w jednej linii („Zamówienie numer 46262”).
  const BR = "\u0001";
  text = text
    .replace(/<br\s*\/?>/gi, BR)
    .replace(/<hr\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<\/?(p|div|tr|li|h[1-6]|table|ul|ol|section|article|header|footer)\b[^>]*>/gi, "\n");
  return stripTags(decodeEntities(stripTags(text)))
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .replace(new RegExp(BR, "g"), "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Wycina całe elementy `<tag …>…</tag>` (z treścią) bez wyrażeń regularnych: od otwarcia do najbliższego
 * zamknięcia. Niezamknięty element — wycina do końca tekstu (bezpieczniej niż zostawić skrypt jako tekst).
 */
function removeElements(html: string, tag: string): string {
  const lower = html.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}`;
  let out = "";
  let pos = 0;
  for (;;) {
    let start = lower.indexOf(open, pos);
    // „<scripts>” albo „<stylex>” to nie ten element — szukamy dalej.
    while (start !== -1 && /[a-z0-9-]/.test(lower[start + open.length] ?? "")) start = lower.indexOf(open, start + 1);
    if (start === -1) return out + html.slice(pos);
    out += html.slice(pos, start);
    const end = lower.indexOf(close, start + open.length);
    if (end === -1) return out;
    const gt = lower.indexOf(">", end);
    if (gt === -1) return out;
    pos = gt + 1;
  }
}

/** Pierwsza część danego typu w drzewie MIME (pomija załączniki z nazwą pliku). */
function findPart(part: GmailPart | undefined, mimeType: string): GmailPart | null {
  if (!part) return null;
  if (part.mimeType === mimeType && !part.filename && part.body?.data) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType);
    if (found) return found;
  }
  return null;
}

/** Systemy sklepowe potrafią wysłać text/plain z „?” zamiast polskich liter („zosta?o ju?”), a HTML poprawny. */
function looksMangled(text: string): boolean {
  // Bez adresów: „?utm_source=” w linku to nie zepsuta litera.
  const noUrls = text.replace(/\S*:\/\/\S*/g, " ");
  return (noUrls.match(/\p{L}\?\p{L}|\?\p{L}/gu)?.length ?? 0) >= 2;
}

/**
 * Treść wiadomości: text/plain, a gdy go nie ma albo jest uszkodzony — text/html zamieniony na tekst.
 * Kodowanie z nagłówka części.
 */
export function messagePlainText(payload: GmailPart | undefined): string {
  const plain = findPart(payload, "text/plain");
  const html = findPart(payload, "text/html");
  const plainText = plain ? decodeBase64Url(plain.body!.data!, partCharset(plain)) : null;
  if (plainText !== null && !(html && looksMangled(plainText))) return plainText;
  return html ? htmlToText(decodeBase64Url(html.body!.data!, partCharset(html))) : (plainText ?? "");
}

/** Część text/html wiadomości (tabele zamówień: wiersze i komórki). null = wiadomość bez HTML. */
export function messageHtml(payload: GmailPart | undefined): string | null {
  const html = findPart(payload, "text/html");
  return html?.body?.data ? decodeBase64Url(html.body.data, partCharset(html)) : null;
}

/** Linia otwierająca cytat: „Dnia … napisał(a):”, „On … wrote:”, „Am … schrieb”, Outlook „-----Original Message-----” / „From:”. */
const QUOTE_START_LINE = new RegExp(
  `^\\s*(?:${QUOTE_LEAD}.{0,160}?(?:napisał|wrote|schrieb|a écrit)|-{2,}\\s*(?:Original Message|Oryginalna wiadomość|Ursprüngliche Nachricht|Wiadomość oryginalna)|(?:From|Od|Von|De):\\s.+)`,
  "i"
);

/** Odcina cytat naszej wiadomości i linie „> …”; zwija puste linie; limit długości. */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Nagłówek cytatu bywa złamany na dwie linie („On Tue, … Filip <f@…>” / „wrote:”).
    if (QUOTE_START_LINE.test(line) || QUOTE_START_LINE.test(`${line} ${lines[i + 1] ?? ""}`)) {
      if (out.length) break;
    }
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  const cleaned = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return cleaned.length > MAX_REPLY_TEXT ? `${cleaned.slice(0, MAX_REPLY_TEXT)}…` : cleaned;
}

// ─── Załączniki PDF ───────────────────────────────────────────────────────

/** Załączniki PDF w drzewie MIME (po typie albo rozszerzeniu — część klientów wysyła octet-stream). */
export function pdfAttachmentRefs(part: GmailPart | undefined): GmailPdfRef[] {
  if (!part) return [];
  const own =
    part.filename &&
    part.body?.attachmentId &&
    (part.mimeType === "application/pdf" || /\.pdf$/i.test(part.filename))
      ? [{ filename: part.filename, attachmentId: part.body.attachmentId, size: Number(part.body.size) || 0 }]
      : [];
  return [...own, ...(part.parts ?? []).flatMap(pdfAttachmentRefs)];
}

/** Treść załącznika wiadomości. null = już nie ma (wiadomość / załącznik usunięty). */
export async function fetchGmailAttachment(
  accessToken: string,
  messageId: string,
  attachmentId: string
): Promise<Buffer | null> {
  const json = await gmailGet<{ data?: string }>(
    accessToken,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`
  );
  return json?.data ? Buffer.from(json.data, "base64url") : null;
}

// ─── Poczta dostawców: wyszukiwanie, metadane, treść, odpowiedź w wątku ───

/** Wiadomości pasujące do zapytania (najnowsze pierwsze), najwyżej `max` — id i wątek z samej listy. */
export async function listGmailMessages(accessToken: string, q: string, max = 300): Promise<Array<{ id: string; threadId: string }>> {
  const out: Array<{ id: string; threadId: string }> = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q, maxResults: String(Math.min(100, max - out.length)) });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await gmailGet<{ messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string }>(
      accessToken,
      `/messages?${params.toString()}`
    );
    out.push(...(page?.messages ?? []));
    pageToken = page?.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

/** Id wiadomości pasujących do zapytania (najnowsze pierwsze), najwyżej `max`. */
export async function listGmailMessageIds(accessToken: string, q: string, max = 300): Promise<string[]> {
  return (await listGmailMessages(accessToken, q, max)).map((m) => m.id);
}

export type GmailAttachmentRef = {
  filename: string;
  attachmentId: string;
  size: number;
  mimeType: string;
  /** Osadzony w treści (Content-ID / Content-Disposition: inline) — logo z podpisu, obrazek wklejony w mail. */
  inline?: boolean;
};

function attachmentRefs(part: GmailPart | undefined): GmailAttachmentRef[] {
  if (!part) return [];
  const own =
    part.filename && part.body?.attachmentId
      ? [
          {
            filename: part.filename,
            attachmentId: part.body.attachmentId,
            size: Number(part.body.size) || 0,
            mimeType: part.mimeType ?? "application/octet-stream",
            // Tylko Content-ID (obrazek wpięty w HTML). Samo „Content-Disposition: inline” daje np. Apple Mail każdemu zdjęciu.
            ...(header(part.headers, "Content-ID") ? { inline: true } : {}),
          },
        ]
      : [];
  return [...own, ...(part.parts ?? []).flatMap(attachmentRefs)];
}

export type GmailMessageMeta = {
  id: string;
  threadId: string;
  labelIds: string[];
  receivedAt: string;
  snippet: string;
  kind: GmailReplyKind;
  from: string;
  /** Nagłówki To i Cc razem — czy odpowiedź poszła na zewnątrz (np. do agencji), czy wewnątrz firmy. */
  to: string;
  subject: string;
  rfcMessageId: string;
  /** Nagłówek References (Message-ID wcześniejszych wiadomości wątku). */
  references: string[];
  attachments: GmailAttachmentRef[];
  /** Wysyłka masowa (List-Unsubscribe / Precedence: bulk) — newsletter, reklama. */
  bulk: boolean;
};

const META_PART = "filename,mimeType,headers,body(attachmentId,size)";
const META_FIELDS = `id,threadId,labelIds,internalDate,snippet,payload(headers,${META_PART},parts(${META_PART},parts(${META_PART},parts(${META_PART}))))`;

/** Nagłówki, fragment i lista załączników — bez treści (szybko, mało danych). null = brak wiadomości. */
export async function getGmailMessageMeta(accessToken: string, id: string): Promise<GmailMessageMeta | null> {
  const m = await gmailGet<GmailThreadMessage & { threadId?: string }>(
    accessToken,
    `/messages/${encodeURIComponent(id)}?format=full&fields=${encodeURIComponent(META_FIELDS)}`
  );
  if (!m?.threadId) return null;
  const headers = m.payload?.headers;
  const snippet = decodeSnippet(m.snippet ?? "");
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds ?? [],
    receivedAt: new Date(Number(m.internalDate ?? 0)).toISOString(),
    snippet,
    kind: classifyReply(headers, snippet),
    from: header(headers, "From"),
    to: [header(headers, "To"), header(headers, "Cc")].filter(Boolean).join(", "),
    subject: header(headers, "Subject"),
    rfcMessageId: header(headers, "Message-ID") || header(headers, "Message-Id"),
    references: header(headers, "References").match(/<[^<>\s]+>/g) ?? [],
    attachments: attachmentRefs(m.payload),
    bulk: Boolean(header(headers, "List-Unsubscribe")) || /^(bulk|list|junk)$/i.test(header(headers, "Precedence").trim()),
  };
}

/** Wątek wiadomości (np. wysłanego ZD) — do przypinania odpowiedzi. null = wiadomości już nie ma. */
export async function getGmailThreadId(accessToken: string, messageId: string): Promise<string | null> {
  const m = await gmailGet<{ threadId?: string }>(
    accessToken,
    `/messages/${encodeURIComponent(messageId)}?format=minimal&fields=threadId`
  );
  return m?.threadId ?? null;
}

/** Treść i HTML wiadomości jednym zapytaniem — ZK z maila czyta tabele z HTML. null = brak wiadomości. */
export async function getGmailMessageTextAndHtml(accessToken: string, id: string): Promise<{ text: string; html: string | null } | null> {
  const part = "filename,mimeType,headers,body/data";
  const fields = `payload(${part},parts(${part},parts(${part},parts(${part}))))`;
  const m = await gmailGet<GmailThreadMessage>(
    accessToken,
    `/messages/${encodeURIComponent(id)}?format=full&fields=${encodeURIComponent(fields)}`
  );
  if (!m) return null;
  return { text: messagePlainText(m.payload), html: messageHtml(m.payload) };
}

/** Cała wiadomość jako plik .eml (MIME z załącznikami) — korpus testu wstecznego „ZK z maila”. null = brak wiadomości. */
export async function getGmailMessageRaw(accessToken: string, id: string): Promise<Buffer | null> {
  const m = await gmailGet<{ raw?: string }>(accessToken, `/messages/${encodeURIComponent(id)}?format=raw`);
  return m?.raw ? Buffer.from(m.raw, "base64url") : null;
}

/** Pełna treść wiadomości bez cytatu (do podglądu w Poczcie dostawców). */
export async function getGmailMessageText(
  accessToken: string,
  id: string,
  /** full = z cytatem i przekazaną treścią (numer przesyłki bywa tylko w przekazanej części). */
  opts: { full?: boolean } = {}
): Promise<string | null> {
  const part = "filename,mimeType,headers,body/data";
  const fields = `payload(${part},parts(${part},parts(${part},parts(${part}))))`;
  const m = await gmailGet<GmailThreadMessage>(
    accessToken,
    `/messages/${encodeURIComponent(id)}?format=full&fields=${encodeURIComponent(fields)}`
  );
  if (!m) return null;
  return opts.full ? messagePlainText(m.payload) : stripQuotedReply(messagePlainText(m.payload));
}

const SEND_MULTIPART_URL = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart";

/**
 * Wysyłka w istniejącym wątku skrzynki (`threadId`) — multipart: metadane JSON + message/rfc822.
 * Nagłówki In-Reply-To / References muszą być już w MIME (inaczej Gmail nie dołączy do wątku).
 */
export async function sendGmailRawInThread(
  accessToken: string,
  mime: Buffer,
  threadId: string,
  opts: GmailSendOpts = {}
): Promise<{ id: string; threadId: string | null }> {
  const boundary = `ontime-${randomBytes(16).toString("hex")}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ threadId })}\r\n` +
        `--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`
    ),
    mime,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  return postGmailSend(
    accessToken,
    SEND_MULTIPART_URL,
    `multipart/related; boundary=${boundary}`,
    new Uint8Array(body),
    "Gmail nie wysłał odpowiedzi",
    opts
  );
}

export type GmailSentInThread = { id: string; at: string; to: string; subject: string; snippet: string };

/** Nasze wiadomości (SENT) w wątku — do pokazania pełnej rozmowy, nie tylko tego, co przyszło. */
export async function getGmailThreadSentMessages(accessToken: string, threadId: string): Promise<GmailSentInThread[] | null> {
  const t = await gmailGet<{ messages?: GmailThreadMessage[] }>(
    accessToken,
    `/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=To&metadataHeaders=Subject&fields=${encodeURIComponent(
      "messages(id,labelIds,internalDate,snippet,payload/headers)"
    )}`
  );
  if (!t) return null;
  return (t.messages ?? [])
    .filter((m) => m.labelIds?.includes("SENT") && m.id)
    .map((m) => ({
      id: m.id!,
      at: new Date(Number(m.internalDate ?? 0)).toISOString(),
      to: header(m.payload?.headers, "To"),
      subject: header(m.payload?.headers, "Subject"),
      snippet: m.snippet ?? "",
    }));
}

/** Adresy z nagłówków To/Cc (małe litery). */
export function headerAddresses(value: string): string[] {
  return [...value.matchAll(/[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[a-z]{2,}/gi)].map((m) => m[0].toLowerCase());
}

/**
 * Kiedy w wątku były nasze wiadomości (SENT) do kogoś spoza firmy — ms epoki, rosnąco. Przekazanie (Fwd)
 * do kolegi w tym samym wątku nie jest odpowiedzią dostawcy. null = brak wątku.
 */
export async function getGmailThreadSentTimes(
  accessToken: string,
  threadId: string,
  isInternal: (email: string) => boolean
): Promise<number[] | null> {
  const t = await gmailGet<{ messages?: GmailThreadMessage[] }>(
    accessToken,
    `/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=To&metadataHeaders=Cc&fields=${encodeURIComponent(
      "messages(labelIds,internalDate,payload/headers)"
    )}`
  );
  if (!t) return null;
  return (t.messages ?? [])
    .filter((m) => m.labelIds?.includes("SENT"))
    .filter((m) => {
      const to = headerAddresses([header(m.payload?.headers, "To"), header(m.payload?.headers, "Cc")].join(","));
      return to.some((e) => !isInternal(e));
    })
    .map((m) => Number(m.internalDate ?? 0))
    .sort((a, b) => a - b);
}
