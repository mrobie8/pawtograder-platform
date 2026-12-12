"use client";

import { DuplicateStudentDialog } from "@/components/exam/DuplicateStudentDialog";
import { FinalizeProgressDialog } from "@/components/exam/FinalizeProgressDialog";
import { ReviewSummary } from "@/components/exam/ReviewSummary";
import { ScanCategoryFilter } from "@/components/exam/ScanCategoryFilter";
import { ScanTable } from "@/components/exam/ScanTable";
import { SpotCheckDialog } from "@/components/exam/SpotCheckDialog";
import { ScanPreviewDialog } from "@/components/exam/ScanPreview";
import { useScanReview } from "@/hooks/useScanReview";
import { useScanReviewShortcuts } from "@/hooks/useScanReviewShortcuts";
import { Button, Flex, Heading, HStack, Spinner, Text, VStack } from "@chakra-ui/react";
import { useCallback, useRef } from "react";

export default function MatchReview({
  batchId,
  classId,
  batchStatus,
  onBatchChanged
}: {
  batchId: number;
  classId: number;
  /** The parent's exam_scan_batches.status for this batch; rows reload whenever it changes. */
  batchStatus: string;
  /** Asks the parent to reload the batch, after something here changed its status. */
  onBatchChanged: () => Promise<void> | void;
}) {
  const confirmButtons = useRef(new Map<number, HTMLButtonElement>());
  const confirmButtonRef = useCallback((id: number, el: HTMLButtonElement | null) => {
    if (el) confirmButtons.current.set(id, el);
    else confirmButtons.current.delete(id);
  }, []);
  // The prompt replaced the row's buttons; put focus back on Confirm instead of losing it.
  const focusConfirm = useCallback((id: number) => {
    requestAnimationFrame(() => confirmButtons.current.get(id)?.focus());
  }, []);
  const {
    scans,
    reviewRows,
    visibleRows,
    categoryFilter,
    categoryCounts,
    progress,
    confidentCount,
    selectedScanId,
    roster,
    ctx,
    loaded,
    rosterLoaded,
    canPickStudent,
    editsBlocked,
    scansError,
    rosterError,
    busy,
    pendingAck,
    dialog,
    summaryOpen,
    summaryError,
    unfinalizedCount,
    confirmedCount,
    needStudentCount,
    flaggedCount,
    createdCount,
    unreviewedCount,
    matchesFrozen,
    canFinalize,
    actions
  } = useScanReview({ batchId, classId, batchStatus, onBatchChanged, onAcknowledgmentClosed: focusConfirm });

  const selectedRow = visibleRows.find((r) => r.id === selectedScanId);
  useScanReviewShortcuts({
    state: {
      dialogOpen: dialog !== null,
      ackOpen: pendingAck !== null,
      summaryOpen,
      selected: selectedRow ? { category: selectedRow.category, hasStudent: !!selectedRow.matched_profile_id } : null,
      editsBlocked: editsBlocked || busy.confirmAll || busy.finalize,
      canPickStudent,
      rowBusy: selectedRow ? !!busy.rows[selectedRow.id] : false
    },
    selectedId: selectedRow?.id ?? null,
    selectedFlagged: selectedRow?.category === "flagged",
    actions
  });

  const scanDialog = dialog?.kind === "scan" ? dialog : null;
  const finalizeDialog = dialog?.kind === "finalize" ? dialog : null;
  const bulkDisabled = editsBlocked || !canPickStudent || Object.keys(busy.rows).length > 0;

  // An errored batch that never got as far as matching has nothing to review.
  if (batchStatus === "error" && loaded && scans.length === 0) return null;

  return (
    <VStack align="stretch" gap={3}>
      <HStack justify="space-between">
        <Heading size="sm">Review matches{loaded ? ` (${scans.length} exams)` : ""}</Heading>
        {!summaryOpen && (
          <HStack gap={2}>
            {/* Opens the spot-check; nothing is written until its Yes (F11). */}
            <Button
              size="sm"
              variant="outline"
              onClick={actions.openSpotCheck}
              disabled={confidentCount === 0 || bulkDisabled}
              loading={busy.confirmAll}
              loadingText={`Confirm all (${confidentCount})`}
            >
              Confirm all ({confidentCount})
            </Button>
            <Button size="sm" colorPalette="green" onClick={actions.openSummary} disabled={!canFinalize}>
              Create {unfinalizedCount} submission(s)
            </Button>
          </HStack>
        )}
      </HStack>
      {/* Always mounted, so screen readers announce the first progress text, not only changes. The
          counter waits for the first load, so it never says "0 of 0" for a batch that has exams. */}
      <HStack role="status" gap={4} wrap="wrap">
        {!loaded && !scansError && (
          <>
            <Spinner size="xs" />
            <Text fontSize="sm">Loading matches…</Text>
          </>
        )}
        {!rosterLoaded && !rosterError && (
          <>
            <Spinner size="xs" />
            <Text fontSize="sm">Loading student list…</Text>
          </>
        )}
        {loaded && (
          <Text fontSize="sm" fontWeight="medium">
            {progress.reviewed} of {progress.total} reviewed
          </Text>
        )}
        {batchStatus === "finalizing" && !finalizeDialog && (
          <>
            <Spinner size="xs" />
            <Text fontSize="sm">
              {loaded
                ? `Creating submissions: ${confirmedCount - unfinalizedCount} of ${confirmedCount}`
                : "Creating submissions…"}
            </Text>
          </>
        )}
      </HStack>
      {scansError && (
        <Text role="alert" fontSize="xs" color="fg.error">
          Couldn&apos;t refresh the matches ({scansError}). What you see may be out of date.
        </Text>
      )}
      {rosterError && (
        <Text role="alert" fontSize="xs" color="fg.error">
          Couldn&apos;t load the student list ({rosterError}). Retrying; until then no student can be picked.
        </Text>
      )}
      {summaryOpen ? (
        <ReviewSummary
          rows={reviewRows}
          ctx={ctx}
          unfinalizedCount={unfinalizedCount}
          flaggedCount={flaggedCount}
          unreviewedCount={unreviewedCount}
          createdCount={createdCount}
          canFinalize={canFinalize}
          matchesFrozen={matchesFrozen}
          busy={busy.finalize || finalizeDialog !== null}
          error={summaryError}
          onFinalize={() => void actions.finalize()}
          onBack={actions.closeSummary}
        />
      ) : (
        <>
          {needStudentCount > 0 && !matchesFrozen && (
            <Text fontSize="sm">
              {needStudentCount} exam(s) need a student. Pick one in the Student column (type to search), then Confirm.
              Flag a sheet that is not a student&apos;s exam.
            </Text>
          )}
          <ScanCategoryFilter
            value={categoryFilter}
            counts={categoryCounts}
            total={scans.length}
            onChange={actions.setCategoryFilter}
          />
          {loaded && (
            <ScanTable
              rows={visibleRows}
              selectedScanId={selectedScanId}
              roster={roster}
              ctx={ctx}
              pendingAck={pendingAck}
              matchesFrozen={editsBlocked}
              rowBusy={busy.rows}
              canPickStudent={canPickStudent}
              rosterLoading={!rosterLoaded && !rosterError}
              actions={actions}
              confirmButtonRef={confirmButtonRef}
            />
          )}
        </>
      )}
      <Flex>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void actions.refresh()}
          loading={busy.refresh}
          loadingText="Refresh"
          disabled={busy.refresh}
        >
          Refresh
        </Button>
      </Flex>
      <ScanPreviewDialog scan={scanDialog} onClose={actions.closeDialog} />
      <SpotCheckDialog
        rows={dialog?.kind === "spotCheck" ? dialog.rows : null}
        error={dialog?.kind === "spotCheck" ? dialog.error : null}
        busy={busy.confirmAll}
        confirmDisabled={bulkDisabled}
        onConfirm={() => void actions.confirmAllConfident()}
        onCancel={actions.closeDialog}
      />
      <DuplicateStudentDialog
        warning={dialog?.kind === "duplicate" ? dialog : null}
        busy={Object.keys(busy.rows).length > 0}
        onYes={() => void actions.reassignDuplicate()}
        onNo={actions.closeDialog}
      />
      <FinalizeProgressDialog
        open={finalizeDialog !== null}
        loaded={loaded}
        confirmedCount={confirmedCount}
        unfinalizedCount={unfinalizedCount}
        submitting={finalizeDialog?.submitting ?? false}
      />
    </VStack>
  );
}
