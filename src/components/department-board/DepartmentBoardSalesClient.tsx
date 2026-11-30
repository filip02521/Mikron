"use client";

import { userFacingErrorText } from "@/lib/ui/user-facing-error";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSalesOnboardingDemo } from "@/components/sales/SalesOnboardingContext";
import {
  buildOnboardingBoardAttention,
  buildOnboardingTablicaDemo,
  ONBOARDING_TABLICA_UNSEEN_QUESTION_IDS,
} from "@/lib/sales/sales-onboarding-demo-data";
import { DepartmentBoardAnswersBanner } from "@/components/department-board/DepartmentBoardAnswersBanner";
import type { DepartmentBoardAttentionBanners } from "@/lib/department-board/board-attention-banners";
import { shouldShowBoardAnswersBanner } from "@/lib/department-board/board-attention-banners";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { SalesBoardTabs } from "@/components/surveys/SalesBoardTabs";
import { NoticeToast } from "@/components/ui/NoticeToast";
import { QuestionThreadCard } from "@/components/department-board/QuestionThreadCard";
import type { DepartmentBoardQuestionFilter } from "@/components/department-board/DepartmentBoardSalesChrome";
import { DepartmentBoardQuestionsEmpty } from "@/components/department-board/DepartmentBoardEmptyPanel";
import { DepartmentBoardGuide } from "@/components/department-board/DepartmentBoardGuide";
import { DepartmentBoardQuestionForm } from "@/components/department-board/DepartmentBoardQuestionForm";
import { DepartmentBoardQuestionToolbar } from "@/components/department-board/DepartmentBoardQuestionToolbar";
import {
  DEPARTMENT_BOARD_NOTES_DISTINCTION_SALES,
  DEPARTMENT_BOARD_QUESTIONS_EXPLAINER,
  DEPARTMENT_BOARD_QUESTIONS_FILTERS,
  DEPARTMENT_BOARD_QUESTIONS_FORM,
  DEPARTMENT_BOARD_SALES_PAGE_DESC,
  DEPARTMENT_BOARD_SALES_PAGE_TITLE,
} from "@/lib/department-board/copy";
import {
  departmentBoardQuestionFilterCounts,
  filterDepartmentBoardQuestions,
  resolveQuestionFilterAfterUnseenCleared,
} from "@/lib/department-board/question-filters";
import { boardQuestionListClass } from "@/lib/department-board/department-board-thread-styles";
import type { DepartmentBoardQuestionsSlice } from "@/lib/data/department-board-shared";
import { cn } from "@/lib/cn";
import { AppBrandContentFooter } from "@/components/layout/AppBrandContentFooter";
import {
  salesPageShellClass,
  salesChromeInsetClass,
} from "@/lib/ui/ontime-theme";
import { SalesListFilterEmptyHint } from "@/components/sales/SalesListEmptyHints";
import { actionCreateQuestion } from "@/app/actions/department-board";
import { convertEmoticons } from "@/lib/ui/emoticons";
import { useBoardQuestionImages } from "@/components/department-board/useBoardQuestionImages";
import {
  initialBoardQuestionProductRows,
  newBoardQuestionProductRow,
  type BoardQuestionProductRow,
} from "@/lib/department-board/question-product";
import { useDeepLinkScrollOnce } from "@/hooks/use-deep-link-scroll-once";
import { useDepartmentBoardSalesQuestionUrl } from "@/hooks/use-department-board-sales-question-url";

export function DepartmentBoardSalesClient({
  initial,
  loadError = null,
  unseenQuestionIds = [],
  unseenOwnQuestionIds = [],
  boardAttention = null,
  focusQuestionId = null,
  readOnly = false,
  surveysCount = null,
  pageTitle,
  previewHint,
  currentSalesPersonId = null,
  currentUserId = null,
}: {
  initial: DepartmentBoardQuestionsSlice;
  loadError?: string | null;
  unseenQuestionIds?: string[];
  unseenOwnQuestionIds?: string[];
  boardAttention?: DepartmentBoardAttentionBanners | null;
  focusQuestionId?: string | null;
  readOnly?: boolean;
  surveysCount?: number | null;
  pageTitle?: string;
  previewHint?: string;
  currentSalesPersonId?: string | null;
  currentUserId?: string | null;
}) {
  const router = useRouter();
  const {
    questionFilter,
    questionSearch,
    setFilter: setQuestionFilter,
    setSearch: setQuestionSearch,
    clearSearch: clearQuestionSearch,
  } = useDepartmentBoardSalesQuestionUrl();
  const tourDemo = useSalesOnboardingDemo("tablica");
  const demoBoard = useMemo(() => buildOnboardingTablicaDemo(), []);
  const board = tourDemo ? { questions: demoBoard.questions, closedQuestions: [] } : initial;
  const allQuestions = useMemo(
    () => [...board.questions, ...board.closedQuestions],
    [board.questions, board.closedQuestions]
  );
  const effectiveUnseenQuestionIds = useMemo(
    () => (tourDemo ? [...ONBOARDING_TABLICA_UNSEEN_QUESTION_IDS] : unseenQuestionIds),
    [tourDemo, unseenQuestionIds]
  );
  const effectiveUnseenOwnQuestionIds = useMemo(
    () => (tourDemo ? [] : unseenOwnQuestionIds),
    [tourDemo, unseenOwnQuestionIds]
  );
  const unseenSet = useMemo(
    () => new Set(effectiveUnseenQuestionIds),
    [effectiveUnseenQuestionIds]
  );
  const unseenOwnSet = useMemo(
    () => new Set(effectiveUnseenOwnQuestionIds),
    [effectiveUnseenOwnQuestionIds]
  );
  const unseenAnswersCount = effectiveUnseenQuestionIds.length;
  const unseenOwnAnswersCount = effectiveUnseenOwnQuestionIds.length;

  const filterCtx = useMemo(
    () => ({
      unseenIds: unseenSet,
      unseenOwnIds: unseenOwnSet,
      currentSalesPersonId,
    }),
    [unseenSet, unseenOwnSet, currentSalesPersonId]
  );

  const filtersLockedByFocus = Boolean(focusQuestionId);
  const focusedQuestion = focusQuestionId
    ? allQuestions.find((question) => question.id === focusQuestionId)
    : undefined;
  const activeQuestionFilter: DepartmentBoardQuestionFilter = filtersLockedByFocus
    ? focusedQuestion?.archived_at
      ? "closed"
      : "all"
    : resolveQuestionFilterAfterUnseenCleared(
        questionFilter,
        unseenAnswersCount,
        unseenOwnAnswersCount
      );

  useEffect(() => {
    if (filtersLockedByFocus) return;
    const resolved = resolveQuestionFilterAfterUnseenCleared(
      questionFilter,
      unseenAnswersCount,
      unseenOwnAnswersCount
    );
    if (resolved !== questionFilter) {
      setQuestionFilter(resolved);
    }
  }, [
    questionFilter,
    unseenAnswersCount,
    unseenOwnAnswersCount,
    filtersLockedByFocus,
    setQuestionFilter,
  ]);
  const focusQuestionMissing = Boolean(focusQuestionId && !focusedQuestion);
  const [questionTitle, setQuestionTitle] = useState("");
  const [questionBody, setQuestionBody] = useState("");
  const [questionProducts, setQuestionProducts] = useState<BoardQuestionProductRow[]>(
    initialBoardQuestionProductRows
  );
  const [questionFormError, setQuestionFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [successToast, setSuccessToast] = useState(false);
  const [warningToast, setWarningToast] = useState<string | null>(null);
  const questionAttachments = useBoardQuestionImages();
  const { clearImages, imageFiles, docFiles } = questionAttachments;

  useEffect(() => {
    return () => {
      clearImages();
    };
  }, [clearImages]);

  const questionFilterCounts = useMemo(
    () =>
      departmentBoardQuestionFilterCounts(allQuestions, {
        search: questionSearch,
        ctx: filterCtx,
      }),
    [allQuestions, questionSearch, filterCtx]
  );

  const statusFilteredQuestions = useMemo(
    () =>
      filterDepartmentBoardQuestions(allQuestions, {
        filter: activeQuestionFilter,
        search: "",
        ctx: filterCtx,
      }),
    [allQuestions, activeQuestionFilter, filterCtx]
  );

  const questionSearchNeedle = questionSearch.trim();
  const filteredQuestions = useMemo(
    () =>
      filterDepartmentBoardQuestions(allQuestions, {
        filter: activeQuestionFilter,
        search: questionSearch,
        ctx: filterCtx,
        focusQuestionId,
      }),
    [allQuestions, activeQuestionFilter, questionSearch, filterCtx, focusQuestionId]
  );

  const refresh = useCallback(() => {
    router.refresh();
  }, [router]);

  useDeepLinkScrollOnce(
    focusQuestionId ? `question-${focusQuestionId}` : null,
    Boolean(focusQuestionId)
  );

  async function submitQuestion() {
    setSaving(true);
    setQuestionFormError(null);
    try {
      const result = await actionCreateQuestion(
        questionTitle,
        convertEmoticons(questionBody),
        questionProducts.map(({ draft }) => ({
          symbol: draft.symbol,
          productName: draft.product,
          subiektTwId: draft.subiektTwId,
          mikranCode: draft.mikranCode,
        })),
        imageFiles,
        docFiles
      );
      setQuestionTitle("");
      setQuestionBody("");
      setQuestionProducts(initialBoardQuestionProductRows());
      clearImages();
      const nextFilter = currentSalesPersonId ? "mine" : "all";
      setQuestionFilter(nextFilter);
      if (result.attachmentError) {
        setWarningToast(result.attachmentError);
      } else {
        setSuccessToast(true);
      }
      refresh();
    } catch (e) {
      const message = userFacingErrorText(e, "Nie udało się wysłać pytania.");
      setQuestionFormError(message);
      throw e instanceof Error ? e : new Error(message);
    } finally {
      setSaving(false);
    }
  }

  const pageDescription = `${DEPARTMENT_BOARD_SALES_PAGE_DESC} ${DEPARTMENT_BOARD_NOTES_DISTINCTION_SALES}`;
  const effectiveAttention = tourDemo ? buildOnboardingBoardAttention() : boardAttention;
  const showAnswersBanner =
    effectiveAttention != null &&
    shouldShowBoardAnswersBanner(effectiveAttention) &&
    activeQuestionFilter !== "unseen" &&
    activeQuestionFilter !== "own_unseen";

  const filtersDisabledReason = filtersLockedByFocus
    ? DEPARTMENT_BOARD_QUESTIONS_FILTERS.focusDisabledHint
    : null;

  return (
    <div className={salesPageShellClass}>
      {successToast ? (
        <NoticeToast
          notice={DEPARTMENT_BOARD_QUESTIONS_FORM.successToast}
          onDismiss={() => setSuccessToast(false)}
        />
      ) : null}
      {warningToast ? (
        <NoticeToast
          notice={{ title: "Pytanie wysłane", text: warningToast, tone: "warning" }}
          onDismiss={() => setWarningToast(null)}
        />
      ) : null}

      {/* Nagłówek na tle, treść w karcie (DESIGN.md → Anatomia ekranu). */}
      <PageHeader
        title={pageTitle ?? DEPARTMENT_BOARD_SALES_PAGE_TITLE}
        hint={pageDescription}
        hintAriaLabel="O pytaniach zespołu"
        actions={<DepartmentBoardGuide />}
      />
      {surveysCount !== null && !readOnly ? <SalesBoardTabs active="questions" pendingSurveys={surveysCount} /> : null}

      <Card padding={false} className="overflow-hidden">

        {loadError && !tourDemo ? (
          <Alert tone="error" className={cn(salesChromeInsetClass, "mt-0")}>
            {loadError}
          </Alert>
        ) : null}

        {previewHint ? (
          <div className="border-b border-slate-100 px-3 py-2.5 sm:px-4">
            <p className="text-xs leading-relaxed text-slate-600">{previewHint}</p>
          </div>
        ) : null}

        {focusQuestionMissing ? (
          <div className="border-b border-slate-100 px-3 py-2.5 sm:px-4">
            <Alert tone="warning">
              Nie znaleziono wskazanego pytania - mogło zostać zarchiwizowane lub usunięte.
            </Alert>
          </div>
        ) : null}

        {showAnswersBanner && effectiveAttention ? (
          <div className="border-b border-slate-100 px-3 py-2.5 sm:px-4">
            <DepartmentBoardAnswersBanner
              count={effectiveAttention.unseenAnswerCount}
              preview={effectiveAttention.unseenAnswerPreview}
            />
          </div>
        ) : null}

        <div className="space-y-4 p-3 pb-20 sm:p-4 sm:pb-4">
          <div className="rounded-lg bg-slate-50 px-3 py-2.5 sm:px-4">
            <p className="text-xs leading-relaxed text-slate-600">
              {DEPARTMENT_BOARD_QUESTIONS_EXPLAINER.body}
            </p>
          </div>

          {!readOnly ? (
            <DepartmentBoardQuestionForm
              embedded
              title={questionTitle}
              body={questionBody}
              products={questionProducts}
              attachments={questionAttachments}
              error={questionFormError}
              saving={saving}
              tourDemo={tourDemo}
              defaultExpanded
              hasQuestions={board.questions.length > 0}
              onTitleChange={setQuestionTitle}
              onBodyChange={setQuestionBody}
              onProductChange={(key, patch) =>
                setQuestionProducts((rows) =>
                  rows.map((row) => (row.key === key ? { ...row, draft: { ...row.draft, ...patch } } : row))
                )
              }
              onAddProduct={() => setQuestionProducts((rows) => [...rows, newBoardQuestionProductRow()])}
              onRemoveProduct={(key) => setQuestionProducts((rows) => rows.filter((row) => row.key !== key))}
              onSubmit={() => submitQuestion()}
            />
          ) : null}

          <DepartmentBoardQuestionToolbar
            domain="sales"
            filter={activeQuestionFilter}
            onFilterChange={setQuestionFilter}
            filtersDisabled={filtersLockedByFocus}
            filtersDisabledReason={filtersDisabledReason}
            search={questionSearch}
            onSearchChange={setQuestionSearch}
            matchCount={filteredQuestions.length}
            totalCount={statusFilteredQuestions.length}
            showSearch={allQuestions.length > 0}
            filterCounts={questionFilterCounts}
            showMine={Boolean(currentSalesPersonId)}
            showUnseen={unseenAnswersCount > 0}
            searchLabel="Szukaj w pytaniach zespołu"
            searchActive={Boolean(questionSearchNeedle)}
          />

          {questionSearchNeedle && filteredQuestions.length === 0 && statusFilteredQuestions.length > 0 ? (
            <SalesListFilterEmptyHint
              query={questionSearchNeedle}
              onClear={clearQuestionSearch}
              entityLabel="pytań"
            />
          ) : filteredQuestions.length === 0 ? (
            <DepartmentBoardQuestionsEmpty domain="sales" filter={activeQuestionFilter} />
          ) : (
            <div className={cn(boardQuestionListClass, "-mx-3 sm:-mx-4")}>
              {filteredQuestions.map((question, index) => (
                <QuestionThreadCard
                  key={question.id}
                  question={question}
                  embedded
                  rowAlternate={index % 2 === 1}
                  unseenReply={unseenSet.has(question.id)}
                  autoMarkSeen={!tourDemo && !readOnly && question.status === "answered"}
                  canReply={!readOnly && !tourDemo && question.created_by === currentUserId}
                  canClose={!readOnly && !tourDemo}
                  canReopen={!readOnly && !tourDemo}
                  audience="sales"
                  defaultExpanded={
                    focusQuestionId === question.id ||
                    (tourDemo && (ONBOARDING_TABLICA_UNSEEN_QUESTION_IDS as readonly string[]).includes(question.id))
                  }
                  onChanged={refresh}
                />
              ))}
            </div>
          )}
        </div>
      </Card>
      <AppBrandContentFooter mobileOnly variant="page" />
    </div>
  );
}
