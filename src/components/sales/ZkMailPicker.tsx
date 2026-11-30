"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { actionZkMailInbox, actionZkMailOpen, type ZkInboxItem, type ZkMailOpenResult } from "@/app/actions/zk-from-mail";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { BrandLoader } from "@/components/ui/BrandLoader";
import { Spinner } from "@/components/ui/Spinner";
import { fieldControlClass } from "@/components/ui/Field";
import { IconChevronDown, IconChevronRight, IconMail, IconPaperclip, IconSearch } from "@/components/icons/StrokeIcons";
import { buttonPrimaryClass, panelTypography } from "@/lib/ui/ontime-theme";
import { cn } from "@/lib/cn";

export type PickedMail = Extract<ZkMailOpenResult, { ok: true }> & { id: string };

const CONNECT_HREF = "/api/google/connect?returnTo=/zk/z-maila";

function shortDate(iso: string): string {
  return new Intl.DateTimeFormat("pl-PL", { day: "2-digit", month: "2-digit", timeZone: "Europe/Warsaw" }).format(new Date(iso));
}

/** Jeden status na wiersz: kto pisze (DESIGN.md: odznaka nie jest klikalna). */
function SenderStatus({ item }: { item: ZkInboxItem }) {
  if (item.senderKind === "own") return <Badge variant="info">Przekazany</Badge>;
  return item.clientName ? <Badge variant="success">Klient w Subiekcie</Badge> : <Badge variant="warning">Nowy adres</Badge>;
}

function ConnectCard({ reconnect }: { reconnect: boolean }) {
  return (
    <Card className="space-y-3">
      <h2 className={panelTypography.sectionTitle}>Wybierz mail z Gmaila</h2>
      <p className="text-sm text-slate-700">
        {reconnect ? "Połączenie z Gmailem wygasło. " : ""}
        OnTime pokaże maile z ostatnich 14 dni i przeczyta tylko ten, który otworzysz. Nic nie wysyła i niczego nie zmienia w
        skrzynce.
      </p>
      <a
        href={CONNECT_HREF}
        className={cn(buttonPrimaryClass, "inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium")}
      >
        <IconMail size={16} aria-hidden />
        {reconnect ? "Połącz Gmail ponownie" : "Połącz Gmail"}
      </a>
    </Card>
  );
}

export function ZkMailPicker({
  connected,
  selectedId,
  disabled,
  onPicked,
}: {
  /** Połączenie zapisane w OnTime (stan z serwera przy wejściu na stronę). */
  connected: boolean;
  selectedId: string | null;
  disabled?: boolean;
  onPicked: (mail: PickedMail) => void;
}) {
  const [items, setItems] = useState<ZkInboxItem[] | null>(null);
  const [mailbox, setMailbox] = useState<string | null>(null);
  const [state, setState] = useState<"connected" | "none" | "reconnect" | "unconfigured">(connected ? "connected" : "none");
  const [error, setError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loading, startLoad] = useTransition();
  const [openingId, setOpeningId] = useState<string | null>(null);

  const load = useCallback(
    (query: string) =>
      startLoad(async () => {
        setError(null);
        const res = await actionZkMailInbox(query);
        if (!res.ok) {
          setError(res.message);
          return;
        }
        setState(res.state);
        if (res.state === "connected") {
          setItems(res.items);
          setMailbox(res.email);
        }
      }),
    []
  );

  useEffect(() => {
    if (connected) load("");
  }, [connected, load]);

  const open = async (item: ZkInboxItem) => {
    if (openingId || disabled) return;
    setOpeningId(item.id);
    setOpenError(null);
    try {
      const res = await actionZkMailOpen(item.id);
      if (res.ok) onPicked({ ...res, id: item.id });
      else {
        setOpenError(res.message);
        if (res.reconnect) setState("reconnect");
      }
    } finally {
      setOpeningId(null);
    }
  };

  if (state === "unconfigured") return null;
  if (state !== "connected") return <ConnectCard reconnect={state === "reconnect"} />;

  const orders = (items ?? []).filter((i) => i.orderLike);
  const others = (items ?? []).filter((i) => !i.orderLike);

  const row = (item: ZkInboxItem) => {
    const selected = item.id === selectedId;
    const opening = item.id === openingId;
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => void open(item)}
          disabled={Boolean(openingId) || disabled}
          aria-current={selected ? "true" : undefined}
          className={cn(
            "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus disabled:cursor-wait",
            selected && "bg-indigo-50/60 hover:bg-indigo-50/80"
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className={cn("break-words", panelTypography.rowTitle)}>
                {item.clientName ?? (item.fromName || item.fromEmail)}
              </span>
              <SenderStatus item={item} />
            </span>
            <span className={cn("block truncate", panelTypography.rowMeta)} title={item.subject}>
              {item.subject || "(bez tematu)"}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-slate-500">
            {item.hasAttachment ? <IconPaperclip size={14} aria-label="Ma załącznik" /> : null}
            {shortDate(item.receivedAt)}
            {opening ? <Spinner className="h-4 w-4" /> : <IconChevronRight size={16} className="text-slate-400" aria-hidden />}
          </span>
        </button>
      </li>
    );
  };

  return (
    <Card className="space-y-3" padding={false}>
      <div className="space-y-3 px-4 pt-4 sm:px-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className={panelTypography.sectionTitle}>Wybierz mail z zamówieniem</h2>
          {mailbox ? <span className={panelTypography.rowMeta}>Maile z ostatnich 14 dni · {mailbox}</span> : null}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            load(search);
          }}
        >
          <input
            aria-label="Szukaj w mailach z ostatnich 14 dni"
            className={fieldControlClass("default", "min-w-0 flex-1")}
            placeholder="Nadawca, temat albo treść"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={loading}>
            {loading ? <Spinner className="h-4 w-4" /> : <IconSearch className="h-4 w-4" />}
            <span className="hidden sm:inline">Szukaj</span>
          </Button>
        </form>
      </div>

      {loading && !items ? (
        <div role="status" className="flex items-center gap-3 px-4 pb-4 text-sm text-slate-700 sm:px-5">
          <BrandLoader size="sm" tile={false} />
          Pobieram maile z ostatnich 14 dni, zwykle kilka sekund.
        </div>
      ) : null}

      {error ? (
        <div className="px-4 pb-4 sm:px-5">
          <Alert tone="error" title="Nie udało się pobrać maili">
            {error}{" "}
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => load(search)}>
              Spróbuj ponownie
            </button>
          </Alert>
        </div>
      ) : null}
      {openError ? (
        <div className="px-4 pb-1 sm:px-5">
          <Alert tone="error">{openError}</Alert>
        </div>
      ) : null}

      {items && items.length === 0 && !loading ? (
        <p className={cn("px-4 pb-4 sm:px-5", panelTypography.rowMeta)}>
          Brak maili z ostatnich 14 dni{search.trim() ? " dla tego wyszukiwania" : ""}. Zmień wyszukiwanie albo wklej treść maila poniżej.
        </p>
      ) : null}

      {items && items.length > 0 ? (
        <div className={cn("border-t border-slate-100", loading && "opacity-60")}>
          {orders.length ? (
            <section aria-label="Wyglądają na zamówienie">
              <h3 className="px-4 pt-3 pb-1 text-[0.8125rem] font-semibold text-slate-700 sm:px-5">
                Wyglądają na zamówienie ({orders.length})
              </h3>
              <ul className="divide-y divide-slate-100">{orders.map(row)}</ul>
            </section>
          ) : null}
          {others.length ? (
            <details className="group border-t border-slate-100" open={orders.length === 0}>
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-3 text-[0.8125rem] font-semibold text-slate-700 hover:bg-slate-50 sm:px-5 [&::-webkit-details-marker]:hidden">
                <IconChevronDown size={14} className="text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
                Pozostałe maile ({others.length})
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">{others.map(row)}</ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
