// Zapis odpowiedzi w wątku tablicy: wpis, pliki, stan pytania i mail do handlowca. Woła go ekran tablicy (po sprawdzeniu
// konta) i zapis organizacji AI (`/api/firma/zapis`, po sprawdzeniu tokenu); samo nie sprawdza uprawnień.
import {
  DEPARTMENT_BOARD_POST_SELECT,
  type DepartmentBoardThreadRow,
} from "@/lib/data/department-board";
import { notifyBoardQuestionReplyToSales } from "@/lib/department-board/notify-board-reply";
import { resolveSupplierInquiries } from "@/lib/department-board/supplier-inquiry-db";
import { boardReplyAttachments, inquiriesToResolveOnReply } from "@/lib/google/gmail-connections";
import { markInquiryMailHandled } from "@/lib/supplier-mail/data";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  BOARD_IMAGE_BUCKET,
  BOARD_SUPPLIER_FILE_MAX_BYTES,
  DEPARTMENT_BOARD_ATTACHMENT_SELECT,
  boardDocumentFileType,
  boardImageStoragePrefix,
  boardSupplierFileType,
  looksLikeBoardDocumentBytes,
  looksLikeBoardImageBytes,
  validateBoardDocuments,
  type BoardThreadAttachmentRow,
} from "@/lib/department-board/attachments";

/** Plik z odpowiedzi dostawcy na zapytanie z tego wątku. */
export type BoardSupplierFileRef = { inquiryId: string; replyId: string; filename: string };
export type BoardSupplierFileData = { filename: string; data: Buffer; ext: string; mime: string };

export async function readBoardDocuments(files: File[] | null | undefined): Promise<BoardSupplierFileData[]> {
  const list = (files ?? []).filter(Boolean);
  const error = validateBoardDocuments(list);
  if (error) throw new Error(error);
  return Promise.all(
    list.map(async (file) => {
      const type = boardDocumentFileType(file.name)!;
      const data = Buffer.from(await file.arrayBuffer());
      if (!looksLikeBoardDocumentBytes(data, type.ext)) {
        throw new Error(`„${file.name}” nie wygląda na plik ${type.ext.toUpperCase()} - zapisz go ponownie i spróbuj jeszcze raz.`);
      }
      return { filename: file.name, data, ...type };
    })
  );
}

export async function uploadBoardQuestionImages(input: {
  supabase: ReturnType<typeof createAdminClient>;
  threadId: string;
  userId: string;
  files: File[];
  /** Ustawione = zdjęcia odpowiedzi; brak = zdjęcia samego pytania. */
  postId?: string;
}): Promise<{ uploaded: number; error?: string }> {
  const { randomUUID } = await import("crypto");
  const uploadedPaths: string[] = [];
  const rows: Array<{
    thread_id: string;
    post_id?: string;
    created_by: string;
    storage_path: string;
    file_name: string;
    mime_type: string;
    byte_size: number;
    sort_order: number;
  }> = [];

  try {
    for (let i = 0; i < input.files.length; i++) {
      const file = input.files[i]!;
      const ext =
        file.type === "image/png"
          ? "png"
          : file.type === "image/webp"
            ? "webp"
            : "jpg";
      const mime =
        file.type === "image/png" || file.type === "image/webp"
          ? file.type
          : "image/jpeg";
      const storagePath = `${boardImageStoragePrefix(input.threadId)}${randomUUID()}.${ext}`;
      const buffer = Buffer.from(await file.arrayBuffer());
      if (!looksLikeBoardImageBytes(buffer, mime)) {
        throw new Error("Plik nie wygląda na prawidłowe zdjęcie.");
      }
      const { error: uploadError } = await input.supabase.storage
        .from(BOARD_IMAGE_BUCKET)
        .upload(storagePath, buffer, {
          contentType: mime,
          upsert: false,
        });
      if (uploadError) {
        throw new Error(uploadError.message);
      }
      uploadedPaths.push(storagePath);
      rows.push({
        thread_id: input.threadId,
        ...(input.postId ? { post_id: input.postId } : {}),
        created_by: input.userId,
        storage_path: storagePath,
        file_name: file.name.slice(0, 200) || `zdjecie-${i + 1}.${ext}`,
        mime_type: mime,
        byte_size: buffer.byteLength,
        sort_order: i,
      });
    }

    const { error: insertError } = await input.supabase
      .from("department_board_thread_attachments")
      .insert(rows);
    if (insertError) {
      throw new Error(insertError.message);
    }
    return { uploaded: rows.length };
  } catch (e) {
    if (uploadedPaths.length) {
      await input.supabase.storage
        .from(BOARD_IMAGE_BUCKET)
        .remove(uploadedPaths)
        .catch(() => {});
    }
    const message =
      e instanceof Error ? e.message.replace(/\n|\r/g, "") : "upload failed";
    console.error("[board-images] upload failed", message);
    return { uploaded: 0, error: message };
  }
}

/** Mail nie niesie załączników — informujemy, że czekają w wątku. */
function boardReplyEmailBody(body: string, imageCount: number, fileCount = 0, ownFileCount = 0): string {
  const notes = [
    imageCount === 1
      ? "Dołączono zdjęcie - zobacz je w wątku na Tablicy."
      : imageCount > 1
        ? `Dołączono zdjęcia (${imageCount}) - zobacz je w wątku na Tablicy.`
        : null,
    fileCount === 1
      ? "Dołączono plik od dostawcy - pobierzesz go z wątku na Tablicy."
      : fileCount > 1
        ? `Dołączono pliki od dostawcy (${fileCount}) - pobierzesz je z wątku na Tablicy.`
        : null,
    ownFileCount === 1
      ? "Dołączono plik - pobierzesz go z wątku na Tablicy."
      : ownFileCount > 1
        ? `Dołączono pliki (${ownFileCount}) - pobierzesz je z wątku na Tablicy.`
        : null,
  ].filter(Boolean);
  if (!notes.length) return body;
  return [body, ...notes].filter(Boolean).join("\n\n");
}

export async function loadBoardSupplierFiles(
  threadId: string,
  refs: BoardSupplierFileRef[]
): Promise<BoardSupplierFileData[]> {
  // Ten sam plik raz; pliki z jednej wiadomości dostawcy — jeden odczyt z Gmaila.
  const groups = new Map<string, { inquiryId: string; replyId: string; filenames: string[] }>();
  for (const ref of refs) {
    const inquiryId = String(ref?.inquiryId ?? "");
    const replyId = String(ref?.replyId ?? "");
    const filename = String(ref?.filename ?? "").trim();
    if (!boardSupplierFileType(filename)) {
      throw new Error(`Pliku „${filename}” nie można dołączyć (dozwolone: PDF, zdjęcia, Excel, Word, CSV).`);
    }
    const key = `${inquiryId}|${replyId}`;
    const group = groups.get(key) ?? { inquiryId, replyId, filenames: [] };
    if (!group.filenames.includes(filename)) group.filenames.push(filename);
    groups.set(key, group);
  }
  const loaded = await Promise.all(
    [...groups.values()].map(async (g) => {
      const files = await boardReplyAttachments({ threadId, ...g, maxBytes: BOARD_SUPPLIER_FILE_MAX_BYTES });
      return g.filenames.map((filename, i) => {
        const file = files?.[i];
        if (file === "too_big") {
          throw new Error(`„${filename}” jest za duży (max ${BOARD_SUPPLIER_FILE_MAX_BYTES / (1024 * 1024)} MB).`);
        }
        if (!file) {
          throw new Error(`Nie udało się pobrać „${filename}” z Gmaila - otwórz wątek ponownie i spróbuj jeszcze raz.`);
        }
        return { filename: file.filename, data: file.data, ...boardSupplierFileType(filename)! };
      });
    })
  );
  return loaded.flat();
}

/** Zapis plików (od dostawcy albo od użytkownika) w magazynie i w wątku; bez postId = pliki samego pytania. */
export async function storeBoardSupplierFiles(input: {
  supabase: ReturnType<typeof createAdminClient>;
  threadId: string;
  userId: string;
  postId?: string;
  files: BoardSupplierFileData[];
  firstSortOrder: number;
}): Promise<{ error?: string }> {
  const { randomUUID } = await import("crypto");
  const uploaded: string[] = [];
  try {
    const rows = [];
    for (const [i, file] of input.files.entries()) {
      const storagePath = `${boardImageStoragePrefix(input.threadId)}${randomUUID()}.${file.ext}`;
      const { error } = await input.supabase.storage
        .from(BOARD_IMAGE_BUCKET)
        .upload(storagePath, file.data, { contentType: file.mime, upsert: false });
      if (error) throw new Error(error.message);
      uploaded.push(storagePath);
      rows.push({
        thread_id: input.threadId,
        ...(input.postId ? { post_id: input.postId } : {}),
        created_by: input.userId,
        storage_path: storagePath,
        file_name: file.filename.slice(0, 200),
        mime_type: file.mime,
        byte_size: file.data.length,
        sort_order: input.firstSortOrder + i,
      });
    }
    const { error } = await input.supabase.from("department_board_thread_attachments").insert(rows);
    if (error) throw new Error(error.message);
    return {};
  } catch (e) {
    if (uploaded.length) await input.supabase.storage.from(BOARD_IMAGE_BUCKET).remove(uploaded).catch(() => {});
    const message = e instanceof Error ? e.message.replace(/\n|\r/g, "") : "upload failed";
    console.error("[board-files] upload failed", message);
    return { error: message };
  }
}

export async function saveBoardReply(input: {
  thread: DepartmentBoardThreadRow;
  userId: string;
  isProcurement: boolean;
  isSales: boolean;
  body: string;
  imageFiles?: File[];
  supplierFileData?: BoardSupplierFileData[];
  docFiles?: BoardSupplierFileData[];
}) {
  const { thread, userId, isProcurement, isSales, body: trimmedBody, imageFiles = [], supplierFileData = [], docFiles = [] } = input;
  const supabase = createAdminClient();
  const now = new Date().toISOString();

  const { data: post, error: postError } = await supabase
    .from("department_board_posts")
    .insert({
      thread_id: thread.id,
      created_by: userId,
      body: trimmedBody,
    })
    .select(DEPARTMENT_BOARD_POST_SELECT)
    .single();

  if (postError) throw new Error(postError.message);

  let attachments: BoardThreadAttachmentRow[] = [];
  if (imageFiles.length || supplierFileData.length || docFiles.length) {
    const failReply = async (message: string): Promise<never> => {
      // Bez załączników odpowiedź jest niepełna — cofamy wpis (wiersze załączników kasują się z nim)
      // i pliki już zapisane w magazynie; szkic zostaje w formularzu.
      const { data: saved } = await supabase
        .from("department_board_thread_attachments")
        .select("storage_path")
        .eq("post_id", post.id);
      const paths = ((saved ?? []) as Array<{ storage_path: string }>).map((r) => r.storage_path);
      if (paths.length) await supabase.storage.from(BOARD_IMAGE_BUCKET).remove(paths).catch(() => {});
      await supabase.from("department_board_posts").delete().eq("id", post.id);
      throw new Error(message);
    };
    const { hasSupabaseConfig } = await import("@/lib/supabase/admin");
    if (!hasSupabaseConfig()) {
      await failReply("Brak konfiguracji przechowywania plików - nie można wysłać załączników.");
    }
    if (imageFiles.length) {
      const upload = await uploadBoardQuestionImages({
        supabase,
        threadId: thread.id,
        userId: userId,
        files: imageFiles,
        postId: post.id,
      });
      if (upload.error) {
        await failReply("Nie udało się wysłać zdjęć. Spróbuj ponownie.");
      }
    }
    if (supplierFileData.length) {
      const stored = await storeBoardSupplierFiles({
        supabase,
        threadId: thread.id,
        userId: userId,
        postId: post.id,
        files: supplierFileData,
        firstSortOrder: imageFiles.length,
      });
      if (stored.error) {
        await failReply("Nie udało się zapisać plików od dostawcy. Spróbuj ponownie.");
      }
    }
    if (docFiles.length) {
      const stored = await storeBoardSupplierFiles({
        supabase,
        threadId: thread.id,
        userId: userId,
        postId: post.id,
        files: docFiles,
        firstSortOrder: imageFiles.length + supplierFileData.length,
      });
      if (stored.error) {
        await failReply("Nie udało się zapisać plików. Spróbuj ponownie.");
      }
    }
    const { data: attachmentRows } = await supabase
      .from("department_board_thread_attachments")
      .select(DEPARTMENT_BOARD_ATTACHMENT_SELECT)
      .eq("post_id", post.id)
      .order("sort_order", { ascending: true });
    attachments = (attachmentRows ?? []) as unknown as BoardThreadAttachmentRow[];
  }

  // Procurement reply → answered; Sales reply (doprecyzowanie) → open
  // Przy podwójnej roli (handlowiec + zakupy) doprecyzowanie własnego pytania
  // traktujemy jak odpowiedź handlowca — bez statusu „answered” i bez maila.
  const isAskerClarification = isSales && thread.created_by === userId;
  const countsAsProcurementReply = isProcurement && !isAskerClarification;
  const nextStatus = countsAsProcurementReply ? ("answered" as const) : ("open" as const);
  const firstProcurementReply =
    countsAsProcurementReply && thread.status === "open";

  const { error: threadError } = await supabase
    .from("department_board_threads")
    .update({
      status: nextStatus,
      ...(firstProcurementReply ? { answered_at: now } : {}),
      updated_at: now,
    })
    .eq("id", thread.id);

  if (threadError) throw new Error(threadError.message);

  // Odpowiedź zakupów kończy „Czeka na dostawcę” (zapytanie z tego wątku).
  if (countsAsProcurementReply) {
    // Tylko zapytania z odpowiedzią dostawcy — „zapytałem, dam znać” nie kończy czekania.
    await inquiriesToResolveOnReply(thread.id)
      .then(async (ids) => {
        await resolveSupplierInquiries(thread.id, ids);
        // Te same odpowiedzi dostawcy znikają z „Do reakcji” w Poczcie dostawców.
        await markInquiryMailHandled(ids, userId);
      })
      .catch((e) => console.error("[tablica] resolve supplier_inquiry_emails", e));
  }

  // Tylko odpowiedź zakupów → e-mail do handlowca (doprecyzowanie handlowca bez maila).
  // Await (nie after+void): wcześniej floating Promise w after() bywał ucinany po
  // zakończeniu Server Action — odpowiedź zapisywała się, mail nie wychodził.
  // Błąd SMTP nie cofa zapisu odpowiedzi.
  if (countsAsProcurementReply) {
    try {
      const result = await notifyBoardQuestionReplyToSales({
        threadId: thread.id,
        salesPersonId: thread.sales_person_id,
        createdByProfileId: thread.created_by,
        questionTitle: thread.title,
        questionBody: thread.body,
        productSymbol: thread.product_symbol,
        productName: thread.product_name,
        replyBody: boardReplyEmailBody(trimmedBody, imageFiles.length, supplierFileData.length, docFiles.length),
      });
      if (!result.emailSent) {
        console.warn(
          "[board-reply-email] not sent",
          String(thread.id).replace(/\n|\r/g, ""),
          String(result.skippedReason ?? result.error ?? "unknown").replace(
            /\n|\r/g,
            ""
          )
        );
      }
    } catch (err) {
      console.error(
        "[board-reply-email] notify failed",
        String(thread.id).replace(/\n|\r/g, ""),
        err instanceof Error ? err.message.replace(/\n|\r/g, "") : "unknown"
      );
    }
  }

  return { post: { ...post, attachments } };
}
