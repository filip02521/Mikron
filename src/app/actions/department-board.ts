"use server";

// @service-role-ok — autoryzacja require*(); service role z pełnym scope po warstwie aplikacji.

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import {
  assertAdminNotInReadOnlyPanelPreview,
  assertAdminPanelAllowsProcurementBoardMutations,
} from "@/lib/auth/guard-admin-panel-preview";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isAdmin, isSalesAccount } from "@/lib/auth-roles";
import {
  DEPARTMENT_BOARD_THREAD_SELECT,
  type DepartmentBoardThreadRow,
} from "@/lib/data/department-board";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SalesNoteColor } from "@/types/database";
import {
  BOARD_IMAGE_BUCKET,
  BOARD_SUPPLIER_FILE_MAX_COUNT,
  isBoardImageStoragePath,
  validateBoardImageBatch,
  validateBoardImageFile,
} from "@/lib/department-board/attachments";
import {
  normalizeBoardQuestionProductList,
  type BoardQuestionProductInput,
} from "@/lib/department-board/question-product";
import { insertBoardQuestionExtraProducts } from "@/lib/department-board/question-products-db";
import {
  loadBoardSupplierFiles,
  readBoardDocuments,
  saveBoardReply,
  storeBoardSupplierFiles,
  uploadBoardQuestionImages,
  type BoardSupplierFileRef,
} from "@/lib/department-board/board-reply";

export type { BoardSupplierFileRef };

function revalidateDepartmentBoard() {
  revalidatePath("/tablica");
  revalidatePath("/zakupy/tablica");
  revalidatePath("/moje");
  revalidatePath("/", "layout");
}

function trimTitle(title: string): string {
  return title.trim().slice(0, 200);
}

function trimBody(body: string): string {
  return body.trim().slice(0, 8000);
}

async function assertProcurementAccess(): Promise<string> {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");
  if (!canAccessOperations(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień do tablicy zakupów.");
  }
  await assertAdminPanelAllowsProcurementBoardMutations(user);
  return user.id;
}

async function assertSalesAccess(): Promise<{ userId: string; salesPersonId: string }> {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");
  if (!isSalesAccount(user.role)) {
    throw new Error("Brak uprawnień do tablicy.");
  }
  await assertAdminNotInReadOnlyPanelPreview(user);
  const salesPerson = await resolveSalesPersonForUser(user);
  if (!salesPerson?.id) {
    throw new Error(
      "Twoje konto nie jest przypisane do profilu handlowca. Poproś administratora o przypisanie."
    );
  }
  return { userId: user.id, salesPersonId: salesPerson.id };
}

async function fetchThread(threadId: string): Promise<DepartmentBoardThreadRow> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_threads")
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .eq("id", threadId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) throw new Error("Nie znaleziono wpisu na tablicy.");
  return data as unknown as DepartmentBoardThreadRow;
}

export async function actionCreateAnnouncement(
  title: string,
  body: string,
  options?: {
    color?: SalesNoteColor;
    pinned?: boolean;
    expires_at?: string | null;
  }
) {
  const userId = await assertProcurementAccess();
  const trimmedTitle = trimTitle(title);
  const trimmedBody = trimBody(body);
  if (!trimmedTitle) throw new Error("Podaj tytuł ogłoszenia.");
  if (!trimmedBody) throw new Error("Treść ogłoszenia nie może być pusta.");

  const expiresRaw = options?.expires_at?.trim().slice(0, 10) || null;
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("department_board_threads")
    .insert({
      kind: "announcement",
      status: "open",
      created_by: userId,
      sales_person_id: null,
      title: trimmedTitle,
      body: trimmedBody,
      color: options?.color ?? "default",
      pinned: options?.pinned ?? false,
      expires_at: expiresRaw ? `${expiresRaw}T23:59:59.999Z` : null,
    })
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}

export async function actionArchiveAnnouncement(threadId: string) {
  await assertProcurementAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "announcement") {
    throw new Error("Można archiwizować tylko ogłoszenia.");
  }
  if (thread.archived_at) return { thread };

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_threads")
    .update({
      archived_at: new Date().toISOString(),
      status: "archived",
      updated_at: new Date().toISOString(),
    })
    .eq("id", threadId)
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}

export async function actionMarkAnnouncementRead(threadId: string) {
  const { userId } = await assertSalesAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "announcement") {
    throw new Error("Oznaczenie odczytu dotyczy tylko ogłoszeń.");
  }

  const supabase = createAdminClient();
  const { error } = await supabase.from("department_board_reads").upsert(
    {
      thread_id: threadId,
      profile_id: userId,
      read_at: new Date().toISOString(),
    },
    { onConflict: "thread_id,profile_id" }
  );

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { ok: true as const };
}

export async function actionMarkQuestionThreadSeen(threadId: string) {
  const { userId } = await assertSalesAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Oznaczenie odczytu dotyczy wątków pytań.");
  }
  if (thread.status !== "answered") {
    return { ok: true as const };
  }

  const supabase = createAdminClient();
  const { error } = await supabase.from("department_board_reads").upsert(
    {
      thread_id: threadId,
      profile_id: userId,
      read_at: new Date().toISOString(),
    },
    { onConflict: "thread_id,profile_id" }
  );

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { ok: true as const };
}

export async function actionCreateQuestion(
  title: string,
  body: string,
  /** Jeden produkt albo lista (pierwszy trafia do kolumn wątku, reszta do department_board_thread_products). */
  product?: BoardQuestionProductInput | BoardQuestionProductInput[] | null,
  images?: File[] | null,
  /** PDF, Excel, Word, CSV — dołączone bez kompresji. */
  files?: File[] | null
) {
  const { userId, salesPersonId } = await assertSalesAccess();
  const trimmedTitle = trimTitle(title);
  const trimmedBody = trimBody(body);
  if (!trimmedTitle) throw new Error("Podaj temat pytania.");
  if (!trimmedBody) throw new Error("Treść pytania nie może być pusta.");

  const imageFiles = validateBoardImages(images);
  const docFiles = await readBoardDocuments(files);

  const [productFields = null, ...extraProducts] = normalizeBoardQuestionProductList(product);

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_threads")
    .insert({
      kind: "question",
      status: "open",
      created_by: userId,
      sales_person_id: salesPersonId,
      title: trimmedTitle,
      body: trimmedBody,
      ...(productFields ?? {
        product_symbol: null,
        product_name: null,
        subiekt_tw_id: null,
        mikran_code: null,
      }),
    })
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  const thread = data as unknown as DepartmentBoardThreadRow;

  let productWarning: string | undefined;
  if (extraProducts.length) {
    try {
      await insertBoardQuestionExtraProducts(thread.id, extraProducts);
    } catch (e) {
      console.error("[tablica] extra products", e instanceof Error ? e.message.replace(/\n|\r/g, "") : "unknown");
      productWarning = `Pytanie zapisano z pierwszym produktem, ale ${extraProducts.length === 1 ? "drugiego nie udało się dodać" : "kolejnych nie udało się dodać"} - dopisz je w odpowiedzi w tym wątku.`;
    }
  }

  let attachmentError: string | undefined;
  let attachmentsUploaded = 0;

  if (imageFiles.length || docFiles.length) {
    const { hasSupabaseConfig } = await import("@/lib/supabase/admin");
    if (!hasSupabaseConfig()) {
      revalidateDepartmentBoard();
      return {
        thread,
        attachmentsUploaded: 0,
        attachmentError: joinWarnings(
          productWarning,
          "Pytanie zapisano, ale brak konfiguracji przechowywania plików - załączniki nie zostały dodane."
        ),
      };
    }
  }
  if (imageFiles.length) {
    const upload = await uploadBoardQuestionImages({
      supabase,
      threadId: thread.id,
      userId,
      files: imageFiles,
    });
    attachmentsUploaded = upload.uploaded;
    attachmentError = upload.error
      ? "Pytanie zapisano, ale nie udało się dodać zdjęć. Spróbuj ponownie w nowym pytaniu."
      : undefined;
  }
  if (docFiles.length) {
    const stored = await storeBoardSupplierFiles({
      supabase,
      threadId: thread.id,
      userId,
      files: docFiles,
      firstSortOrder: imageFiles.length,
    });
    if (stored.error) {
      // Oba zapisy nieudane: komunikat o plikach nie może przykryć tego o zdjęciach.
      attachmentError = attachmentError
        ? "Pytanie zapisano, ale nie udało się dodać zdjęć ani plików. Dołącz je w odpowiedzi w tym wątku."
        : "Pytanie zapisano, ale nie udało się dodać plików. Dołącz je w odpowiedzi w tym wątku.";
    } else {
      attachmentsUploaded += docFiles.length;
    }
  }

  revalidateDepartmentBoard();
  return {
    thread,
    attachmentsUploaded,
    attachmentError: joinWarnings(productWarning, attachmentError),
  };
}

function joinWarnings(...parts: (string | undefined)[]): string | undefined {
  return parts.filter(Boolean).join(" ") || undefined;
}

function validateBoardImages(images: File[] | null | undefined): File[] {
  const imageFiles = (images ?? []).filter(Boolean);
  const batchError = validateBoardImageBatch(imageFiles.length);
  if (batchError) throw new Error(batchError);
  for (const file of imageFiles) {
    const fileError = validateBoardImageFile(file);
    if (fileError) throw new Error(fileError);
  }
  return imageFiles;
}

/** Dokumenty od użytkownika: typ, rozmiar i pierwsze bajty sprawdzone przed zapisem czegokolwiek. */
/** Signed URL do podglądu zdjęcia albo pobrania pliku z wątku (handlowiec / zakupy / admin). */
export async function actionGetBoardQuestionImageUrl(
  attachmentId: string
): Promise<{ url: string | null; error?: string }> {
  const user = await getSessionUser();
  if (!user?.id) return { url: null, error: "Zaloguj się ponownie." };
  const canRead =
    isAdmin(user.role) ||
    canAccessOperations(user.role, user.assignedWorkspaces) ||
    isSalesAccount(user.role);
  if (!canRead) return { url: null, error: "Brak uprawnień." };

  const id = attachmentId?.trim();
  if (!id) return { url: null, error: "Brak załącznika." };

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_thread_attachments")
    .select("id, storage_path, thread_id")
    .eq("id", id)
    .maybeSingle();

  if (error || !data?.storage_path) {
    return { url: null, error: "Nie znaleziono załącznika." };
  }
  if (!isBoardImageStoragePath(data.storage_path, data.thread_id)) {
    return { url: null, error: "Nieprawidłowa ścieżka załącznika." };
  }

  const { data: signed, error: signedError } = await supabase.storage
    .from(BOARD_IMAGE_BUCKET)
    .createSignedUrl(data.storage_path, 3600);

  if (signedError || !signed?.signedUrl) {
    return { url: null, error: "Nie udało się otworzyć załącznika." };
  }
  return { url: signed.signedUrl };
}

export async function actionReplyToQuestion(
  threadId: string,
  body: string,
  images?: File[] | null,
  supplierFiles?: BoardSupplierFileRef[] | null,
  /** PDF, Excel, Word, CSV od osoby odpowiadającej (obie strony). */
  files?: File[] | null
) {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");

  const isProcurement = canAccessOperations(user.role, user.assignedWorkspaces);
  const isSales = isSalesAccount(user.role);
  if (!isProcurement && !isSales) {
    throw new Error("Brak uprawnień do tablicy.");
  }

  if (isSales) {
    await assertAdminNotInReadOnlyPanelPreview(user);
    const salesPerson = await resolveSalesPersonForUser(user);
    if (!salesPerson?.id) {
      throw new Error(
        "Twoje konto nie jest przypisane do profilu handlowca. Poproś administratora o przypisanie."
      );
    }
  }

  if (isProcurement) {
    await assertAdminPanelAllowsProcurementBoardMutations(user);
  }

  const trimmedBody = trimBody(body);
  const imageFiles = validateBoardImages(images);
  const supplierRefs = (supplierFiles ?? []).filter(Boolean);
  if (supplierRefs.length && !isProcurement) throw new Error("Pliki od dostawcy dołącza dział zakupów.");
  if (supplierRefs.length > BOARD_SUPPLIER_FILE_MAX_COUNT) {
    throw new Error(`Możesz dołączyć najwyżej ${BOARD_SUPPLIER_FILE_MAX_COUNT} plików od dostawcy.`);
  }
  const docFiles = await readBoardDocuments(files);
  if (!trimmedBody && !imageFiles.length && !supplierRefs.length && !docFiles.length) {
    throw new Error("Napisz wiadomość albo dodaj zdjęcie lub plik.");
  }

  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Odpowiedź można dodać tylko do pytania.");
  }
  if (thread.archived_at) {
    throw new Error("Ten wątek jest zakończony i nie można na niego odpowiadać.");
  }

  if (isSales && thread.created_by !== user.id) {
    throw new Error("Możesz odpowiadać tylko we własnych pytaniach.");
  }

  // Pliki od dostawcy pobierane przed zapisem wpisu — błąd Gmaila nie zostawia odpowiedzi bez załączników.
  const supplierFileData = supplierRefs.length ? await loadBoardSupplierFiles(threadId, supplierRefs) : [];

  const saved = await saveBoardReply({
    thread, userId: user.id, isProcurement, isSales, body: trimmedBody, imageFiles, supplierFileData, docFiles,
  });
  revalidateDepartmentBoard();
  return saved;
}

export async function actionArchiveQuestion(threadId: string) {
  const userId = await assertProcurementAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Można archiwizować tylko pytania.");
  }
  if (thread.archived_at) return { thread };

  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("department_board_threads")
    .update({
      archived_at: now,
      closed_by: userId,
      status: "archived",
      updated_at: now,
    })
    .eq("id", threadId)
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}

export async function actionCloseQuestion(threadId: string) {
  const { userId } = await assertSalesAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Zamykanie dotyczy tylko pytań.");
  }
  if (thread.archived_at) return { thread };
  if (thread.created_by !== userId) {
    throw new Error("Możesz zamknąć tylko własne pytanie.");
  }

  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("department_board_threads")
    .update({
      archived_at: now,
      closed_by: userId,
      status: "archived",
      updated_at: now,
    })
    .eq("id", threadId)
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}

export async function actionReopenQuestion(threadId: string) {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");

  const isProcurement = canAccessOperations(user.role, user.assignedWorkspaces);
  const isSales = isSalesAccount(user.role);
  if (!isProcurement && !isSales) {
    throw new Error("Brak uprawnień do tablicy.");
  }

  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Ponowne otwarcie dotyczy tylko pytań.");
  }
  if (!thread.archived_at) return { thread };

  if (isSales && thread.created_by !== user.id) {
    throw new Error("Możesz otworzyć ponownie tylko własne pytanie.");
  }

  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const hasReplies = await supabase
    .from("department_board_posts")
    .select("id", { count: "exact", head: true })
    .eq("thread_id", threadId);

  const nextStatus = (hasReplies.count ?? 0) > 0 ? "answered" as const : "open" as const;

  const { data, error } = await supabase
    .from("department_board_threads")
    .update({
      archived_at: null,
      closed_by: null,
      status: nextStatus,
      updated_at: now,
    })
    .eq("id", threadId)
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}

/** Trwałe usunięcie zakończonego wątku — tylko administrator. */
export async function actionDeleteClosedQuestion(threadId: string) {
  const user = await getSessionUser();
  if (!user?.id) throw new Error("Zaloguj się ponownie.");
  if (!isAdmin(user.role)) {
    throw new Error("Tylko administrator może trwale usuwać zakończone wątki.");
  }
  await assertAdminPanelAllowsProcurementBoardMutations(user);

  const thread = await fetchThread(threadId);
  if (thread.kind !== "question") {
    throw new Error("Usuwanie dotyczy tylko pytań.");
  }
  if (!thread.archived_at) {
    throw new Error("Można usuwać tylko zakończone wątki.");
  }

  const supabase = createAdminClient();

  // Najpierw Storage — CASCADE w DB skasuje wiersze attachments, ale nie obiekty w buckecie.
  const { data: attachmentRows } = await supabase
    .from("department_board_thread_attachments")
    .select("storage_path")
    .eq("thread_id", threadId);
  const paths = (attachmentRows ?? [])
    .map((r) => r.storage_path)
    .filter((p): p is string => Boolean(p?.trim()));
  if (paths.length) {
    await supabase.storage.from(BOARD_IMAGE_BUCKET).remove(paths).catch(() => {});
  }

  const { error } = await supabase.from("department_board_threads").delete().eq("id", threadId);

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { ok: true as const };
}

export async function actionToggleAnnouncementPin(threadId: string, pinned: boolean) {
  await assertProcurementAccess();
  const thread = await fetchThread(threadId);
  if (thread.kind !== "announcement") {
    throw new Error("Przypięcie dotyczy tylko ogłoszeń.");
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("department_board_threads")
    .update({ pinned, updated_at: new Date().toISOString() })
    .eq("id", threadId)
    .select(DEPARTMENT_BOARD_THREAD_SELECT)
    .single();

  if (error) throw new Error(error.message);
  revalidateDepartmentBoard();
  return { thread: data as unknown as DepartmentBoardThreadRow };
}
