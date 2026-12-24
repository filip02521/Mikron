import {
  DEPARTMENT_BOARD_ATTACHMENT_SELECT,
  DEPARTMENT_BOARD_ATTACHMENT_SELECT_LEGACY,
  type BoardThreadAttachmentRow,
} from "@/lib/department-board/attachments";
import { createAdminClient } from "@/lib/supabase/admin";
import { query } from "@/lib/db/pool";
import {
  isBoardAnswerUnseen,
  countUnseenOwnBoardAnswers,
  latestOwnUnseenAnswerActivityAt,
  latestQuestionActivityAt,
  pickUnseenAnswerPreview,
  type UnseenBoardAnswer,
} from "@/lib/department-board/attention";
import { listSupplierInquiries, threadIdsAwaitingSupplier } from "@/lib/department-board/supplier-inquiry-db";
import { fetchBoardQuestionExtraProducts } from "@/lib/department-board/question-products-db";
import { sortAnnouncements, sortClosedQuestions, sortQuestions } from "@/lib/department-board/sort";
import type { DepartmentBoardThread } from "@/types/database";
import {
  procurementBoardAnnouncementHref,
  procurementBoardQuestionHref,
  procurementBoardQuestionsListHref,
  salesBoardAnnouncementHref,
  type DepartmentBoardAnnouncementsSlice,
  type DepartmentBoardAuthor,
  type DepartmentBoardData,
  type DepartmentBoardPostRow,
  type DepartmentBoardQuestion,
  type DepartmentBoardQuestionsSlice,
  type DepartmentBoardThreadRow,
  type SalesBoardAttentionSnapshot,
} from "@/lib/data/department-board-shared";

export {
  procurementBoardAnnouncementHref,
  procurementBoardQuestionHref,
  procurementBoardQuestionsListHref,
  salesBoardAnnouncementHref,
  type DepartmentBoardAnnouncementsSlice,
  type DepartmentBoardAuthor,
  type DepartmentBoardData,
  type DepartmentBoardPostRow,
  type DepartmentBoardQuestion,
  type DepartmentBoardQuestionsSlice,
  type DepartmentBoardThreadRow,
  type SalesBoardAttentionSnapshot,
};

export const DEPARTMENT_BOARD_THREAD_SELECT =
  "id, kind, status, created_by, sales_person_id, title, body, product_symbol, product_name, subiekt_tw_id, mikran_code, color, pinned, published_at, expires_at, answered_at, archived_at, closed_by, created_at, updated_at, author:profiles!created_by(email, role), sales_person:sales_people(id, name), closed_by_profile:profiles!closed_by(email, role)";

export const DEPARTMENT_BOARD_POST_SELECT =
  "*, author:profiles!created_by(email, role, sales_person:sales_people(id, name))";

function isAnnouncementActive(row: DepartmentBoardThread): boolean {
  if (row.archived_at) return false;
  if (!row.expires_at) return true;
  return new Date(row.expires_at).getTime() > Date.now();
}

/** Filtr ważności ogłoszeń — wartość ISO w cudzysłowie (PostgREST). */
export function activeAnnouncementExpiryOr(nowIso: string): string {
  return `expires_at.is.null,expires_at.gt."${nowIso}"`;
}

export async function fetchDepartmentBoardThreadKind(
  threadId: string
): Promise<DepartmentBoardThread["kind"] | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_threads")
    .select("kind")
    .eq("id", threadId)
    .maybeSingle();

  if (error || !data?.kind) return null;
  return data.kind;
}

/**
 * Zamyka wątki pytań bez aktywności przez 2 dni, jeśli zakupy choć raz odpisały.
 * Pomija wątki czekające na odpowiedź dostawcy („Zapytaj dostawcę”).
 */
async function autoCloseStaleBoardQuestions(): Promise<void> {
  const supabase = createAdminClient();
  const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();
  // Błąd odczytu nie może zablokować tablicy — wtedy zamykamy jak dotąd (bez wyjątków).
  const awaitingSupplier = await threadIdsAwaitingSupplier().catch((e) => {
    console.error("[tablica] supplier_inquiry_emails (auto-close)", e);
    return [] as string[];
  });

  let staleQuery = supabase
    .from("department_board_threads")
    .update({
      archived_at: now,
      closed_by: null,
      status: "archived",
      updated_at: now,
    })
    .eq("kind", "question")
    .is("archived_at", null)
    .not("answered_at", "is", null)
    .lt("updated_at", cutoff);
  if (awaitingSupplier.length) {
    staleQuery = staleQuery.not("id", "in", `(${awaitingSupplier.join(",")})`);
  }
  await staleQuery;
}

/**
 * Tylko pytania — dla /tablica handlowca (bez ogłoszeń).
 * `autoClose: false` — czysty odczyt (trasy `/api/firma/*`), bez zamykania starych wątków.
 */
export async function fetchDepartmentBoardQuestions(
  options: { autoClose?: boolean } = {}
): Promise<DepartmentBoardQuestionsSlice> {
  const supabase = createAdminClient();

  if (options.autoClose !== false) await autoCloseStaleBoardQuestions();

  const [activeRes, closedRes] = await Promise.all([
    supabase
      .from("department_board_threads")
      .select(DEPARTMENT_BOARD_THREAD_SELECT)
      .eq("kind", "question")
      .is("archived_at", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("department_board_threads")
      .select(DEPARTMENT_BOARD_THREAD_SELECT)
      .eq("kind", "question")
      .not("archived_at", "is", null)
      .order("archived_at", { ascending: false }),
  ]);

  if (activeRes.error) throw new Error(activeRes.error.message);
  if (closedRes.error) throw new Error(closedRes.error.message);

  const activeRows = (activeRes.data ?? []) as unknown as DepartmentBoardThreadRow[];
  const closedRows = (closedRes.data ?? []) as unknown as DepartmentBoardThreadRow[];
  const allRows = [...activeRows, ...closedRows];
  const allIds = allRows.map((q) => q.id);

  let posts: DepartmentBoardPostRow[] = [];
  const attachmentsByThread = new Map<string, BoardThreadAttachmentRow[]>();
  const attachmentsByPost = new Map<string, BoardThreadAttachmentRow[]>();
  if (allIds.length) {
    const fetchAttachments = (select: string) =>
      supabase
        .from("department_board_thread_attachments")
        .select(select)
        .in("thread_id", allIds)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

    const [postsRes, firstAttachmentsRes] = await Promise.all([
      supabase
        .from("department_board_posts")
        .select(DEPARTMENT_BOARD_POST_SELECT)
        .in("thread_id", allIds)
        .order("created_at", { ascending: true }),
      fetchAttachments(DEPARTMENT_BOARD_ATTACHMENT_SELECT),
    ]);
    if (postsRes.error) throw new Error(postsRes.error.message);
    posts = (postsRes.data ?? []) as unknown as DepartmentBoardPostRow[];

    let attachmentsRes = firstAttachmentsRes;
    // Migracja 166 (post_id) może jeszcze nie być na środowisku — zdjęcia pytań dalej działają.
    if (attachmentsRes.error?.message?.includes("post_id")) {
      attachmentsRes = await fetchAttachments(DEPARTMENT_BOARD_ATTACHMENT_SELECT_LEGACY);
    }
    if (attachmentsRes.error) {
      // Migracja 133 może jeszcze nie być na środowisku — nie blokuj Tablicy.
      if (!attachmentsRes.error.message?.includes("department_board_thread_attachments")) {
        throw new Error(attachmentsRes.error.message);
      }
    } else {
      for (const row of (attachmentsRes.data ?? []) as unknown as BoardThreadAttachmentRow[]) {
        const target = row.post_id ? attachmentsByPost : attachmentsByThread;
        const key = row.post_id ?? row.thread_id;
        const list = target.get(key) ?? [];
        list.push(row);
        target.set(key, list);
      }
    }
  }

  const [inquiriesByThread, extraProductsByThread] = await Promise.all([
    listSupplierInquiries(allIds),
    fetchBoardQuestionExtraProducts(allIds),
  ]);

  const postsByThread = new Map<string, DepartmentBoardPostRow[]>();
  for (const post of posts) {
    const list = postsByThread.get(post.thread_id) ?? [];
    list.push({ ...post, attachments: attachmentsByPost.get(post.id) ?? [] });
    postsByThread.set(post.thread_id, list);
  }

  const buildQuestions = (rows: DepartmentBoardThreadRow[]) =>
    sortQuestions(
      rows.map((row) => ({
        ...row,
        posts: postsByThread.get(row.id) ?? [],
        attachments: attachmentsByThread.get(row.id) ?? [],
        supplierInquiries: inquiriesByThread.get(row.id) ?? [],
        extraProducts: extraProductsByThread.get(row.id) ?? [],
      }))
    );

  return {
    questions: buildQuestions(activeRows),
    closedQuestions: sortClosedQuestions(
      closedRows.map((row) => ({
        ...row,
        posts: postsByThread.get(row.id) ?? [],
        attachments: attachmentsByThread.get(row.id) ?? [],
        supplierInquiries: inquiriesByThread.get(row.id) ?? [],
        extraProducts: extraProductsByThread.get(row.id) ?? [],
      }))
    ),
  };
}

/** Tylko ogłoszenia — dla sekcji na /moje (bez pytań). */
export async function fetchDepartmentBoardAnnouncements(
  profileId: string | null
): Promise<DepartmentBoardAnnouncementsSlice> {
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  const announcementsRes = await supabase
    .from("department_board_threads")
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .eq("kind", "announcement")
    .is("archived_at", null)
    .or(activeAnnouncementExpiryOr(nowIso));

  if (announcementsRes.error) throw new Error(announcementsRes.error.message);

  const announcements = sortAnnouncements(
    (announcementsRes.data ?? []).filter(isAnnouncementActive) as unknown as DepartmentBoardThreadRow[]
  );

  let readAnnouncementIds: string[] = [];
  if (profileId && announcements.length) {
    const readsRes = await supabase
      .from("department_board_reads")
      .select("thread_id")
      .eq("profile_id", profileId)
      .in(
        "thread_id",
        announcements.map((a) => a.id)
      );
    if (readsRes.error) throw new Error(readsRes.error.message);
    readAnnouncementIds = (readsRes.data ?? []).map((r) => r.thread_id);
  }

  return { announcements, readAnnouncementIds };
}

/** Pełna tablica — zakupy (ogłoszenia + pytania). */
export async function fetchDepartmentBoard(
  profileId: string | null
): Promise<DepartmentBoardData> {
  const [announcementsSlice, questionsSlice] = await Promise.all([
    fetchDepartmentBoardAnnouncements(profileId),
    fetchDepartmentBoardQuestions(),
  ]);

  return {
    announcements: announcementsSlice.announcements,
    readAnnouncementIds: announcementsSlice.readAnnouncementIds,
    questions: questionsSlice.questions,
    closedQuestions: questionsSlice.closedQuestions,
  };
}

/** Zakupy/admin: aktywne pytania bez odpowiedzi (status open, nie zarchiwizowane). */
/**
 * Pytania do reakcji zakupów: bez odpowiedzi albo z odpowiedzią dostawcy (lub zwrotem) na zapytanie,
 * na którą zakupy jeszcze nie odpisały w wątku. Licznik w menu i dźwięk tablicy — jak przy nowym pytaniu.
 */
export async function countOpenDepartmentBoardQuestions(): Promise<number> {
  try {
    const { rows } = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.department_board_threads t
        WHERE t.kind = 'question' AND t.archived_at IS NULL
          AND (t.status = 'open' OR EXISTS (
            SELECT 1 FROM public.supplier_inquiry_emails i
              JOIN public.supplier_mail_messages m ON m.case_kind = 'inquiry' AND m.case_id = i.id
             WHERE i.thread_id = t.id AND i.resolved_at IS NULL
               AND m.kind IN ('supplier', 'bounce') AND m.received_at > i.sent_at))`
    );
    return rows[0]?.n ?? 0;
  } catch {
    // Przed migracjami 174 / 178 — same pytania bez odpowiedzi.
  }
  const supabase = createAdminClient();
  const { count, error } = await supabase
    .from("department_board_threads")
    .select("id", { count: "exact", head: true })
    .eq("kind", "question")
    .eq("status", "open")
    .is("archived_at", null);

  if (error) return 0;
  return count ?? 0;
}

/** Przypięte, aktywne ogłoszenia — wspólne dla handlowców i panelu zakupów. */
export async function fetchPinnedActiveAnnouncements(): Promise<
  Pick<DepartmentBoardThreadRow, "id" | "title" | "body">[]
> {
  const supabase = createAdminClient();
  const { data, error } = await activeAnnouncementsQuery(supabase);
  if (error) return [];

  return sortAnnouncements(
    ((data ?? []) as unknown as DepartmentBoardThreadRow[]).filter(isAnnouncementActive)
  )
    .filter((row) => row.pinned)
    .map((row) => ({ id: row.id, title: row.title, body: row.body }));
}

export async function countActiveDepartmentBoardAnnouncements(): Promise<number> {
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();
  const { count, error } = await supabase
    .from("department_board_threads")
    .select("id", { count: "exact", head: true })
    .eq("kind", "announcement")
    .is("archived_at", null)
    .or(activeAnnouncementExpiryOr(nowIso));

  if (error) return 0;
  return count ?? 0;
}

async function activeAnnouncementsQuery(supabase: ReturnType<typeof createAdminClient>) {
  const nowIso = new Date().toISOString();
  return supabase
    .from("department_board_threads")
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .eq("kind", "announcement")
    .is("archived_at", null)
    .or(activeAnnouncementExpiryOr(nowIso));
}

/** Podgląd uwagi handlowca: ogłoszenia, odpowiedzi, przypięte. */
export async function fetchSalesBoardAttentionSnapshot(
  profileId: string
): Promise<SalesBoardAttentionSnapshot> {
  const supabase = createAdminClient();

  const [announcementsRes, questionsRes] = await Promise.all([
    activeAnnouncementsQuery(supabase),
    supabase
      .from("department_board_threads")
      .select("id, title, created_by, answered_at, status")
      .eq("kind", "question")
      .eq("status", "answered")
      .is("archived_at", null),
  ]);

  const announcements = sortAnnouncements(
    ((announcementsRes.data ?? []) as unknown as DepartmentBoardThreadRow[]).filter(isAnnouncementActive)
  );

  let unreadAnnouncementCount = 0;
  let unreadAnnouncementLatestTitle: string | null = null;
  let unreadAnnouncementBannerCount = 0;
  let unreadAnnouncementBannerLatestTitle: string | null = null;
  let unreadAnnouncementBannerLatestId: string | null = null;

  const pinnedAnnouncements = announcements.filter((a) => a.pinned);
  const pinnedIds = new Set(pinnedAnnouncements.map((a) => a.id));

  if (announcements.length) {
    const annIds = announcements.map((a) => a.id);
    const { data: reads } = await supabase
      .from("department_board_reads")
      .select("thread_id")
      .eq("profile_id", profileId)
      .in("thread_id", annIds);
    const readSet = new Set((reads ?? []).map((r) => r.thread_id));
    const unread = announcements.filter((a) => !readSet.has(a.id));
    const unreadNotPinned = unread.filter((a) => !pinnedIds.has(a.id));
    unreadAnnouncementCount = unread.length;
    unreadAnnouncementLatestTitle = unread[0]?.title ?? null;
    unreadAnnouncementBannerCount = unreadNotPinned.length;
    unreadAnnouncementBannerLatestTitle = unreadNotPinned[0]?.title ?? null;
    unreadAnnouncementBannerLatestId = unreadNotPinned[0]?.id ?? null;
  }

  const questionRows = questionsRes.data ?? [];
  const questionIds = questionRows.map((q) => q.id);

  const unseenAnswerItems: UnseenBoardAnswer[] = [];

  if (questionIds.length) {
    const { data: posts } = await supabase
      .from("department_board_posts")
      .select("thread_id, created_at")
      .in("thread_id", questionIds);

    const postsByThread = new Map<string, string[]>();
    for (const post of posts ?? []) {
      const list = postsByThread.get(post.thread_id) ?? [];
      list.push(post.created_at);
      postsByThread.set(post.thread_id, list);
    }

    const { data: reads } = await supabase
      .from("department_board_reads")
      .select("thread_id, read_at")
      .eq("profile_id", profileId)
      .in("thread_id", questionIds);

    const readMap = new Map((reads ?? []).map((r) => [r.thread_id, r.read_at]));

    for (const q of questionRows) {
      const latestActivityAt = latestQuestionActivityAt(
        q.answered_at,
        postsByThread.get(q.id) ?? []
      );
      if (!isBoardAnswerUnseen(readMap.get(q.id), latestActivityAt)) continue;
      unseenAnswerItems.push({
        threadId: q.id,
        title: q.title,
        isOwnQuestion: q.created_by === profileId,
        latestActivityAt: latestActivityAt!,
      });
    }

    unseenAnswerItems.sort((a, b) => b.latestActivityAt.localeCompare(a.latestActivityAt));
  }

  const preview = pickUnseenAnswerPreview(unseenAnswerItems);
  const unseenOwnAnswerCount = countUnseenOwnBoardAnswers(unseenAnswerItems);
  const latestOwnAnswerActivityAt = latestOwnUnseenAnswerActivityAt(unseenAnswerItems);
  const unseenOwnQuestionIds = unseenAnswerItems
    .filter((item) => item.isOwnQuestion)
    .map((item) => item.threadId);

  return {
    unreadAnnouncementCount,
    unreadAnnouncementLatestTitle,
    unreadAnnouncementBannerCount,
    unreadAnnouncementBannerLatestTitle,
    unreadAnnouncementBannerLatestId,
    unseenAnswerCount: unseenAnswerItems.length,
    unseenOwnAnswerCount,
    latestOwnAnswerActivityAt,
    unseenAnswerPreview: preview
      ? {
          threadId: preview.threadId,
          title: preview.title,
          isOwnQuestion: preview.isOwnQuestion,
        }
      : null,
    unseenQuestionIds: unseenAnswerItems.map((i) => i.threadId),
    unseenOwnQuestionIds,
    pinnedAnnouncements,
    navBadgeCount: unseenOwnAnswerCount,
  };
}

/** Badge na /tablica — własne aktywne pytania z nową odpowiedzią (nie wszystkie wątki działu). */
export async function countSalesTablicaNavBadge(profileId: string): Promise<number> {
  const snapshot = await fetchSalesBoardAttentionSnapshot(profileId);
  return snapshot.unseenOwnAnswerCount;
}
