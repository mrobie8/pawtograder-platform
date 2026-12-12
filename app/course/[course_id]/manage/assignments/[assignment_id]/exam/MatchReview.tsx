"use client";

import { FinalizeProgressDialog } from "@/components/exam/FinalizeProgressDialog";
import { ReviewSummary } from "@/components/exam/ReviewSummary";
import { ScanCategoryFilter } from "@/components/exam/ScanCategoryFilter";
import { ScanTable } from "@/components/exam/ScanTable";
import { SpotCheckDialog } from "@/components/exam/SpotCheckDialog";
import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogHeader,
  DialogRoot,
  DialogTitle
} from "@/components/ui/dialog";
import { useScanReview } from "@/hooks/useScanReview";
import { Button, Flex, Heading, HStack, Image, Spinner, Text, VStack } from "@chakra-ui/react";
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

  const scanDialog = dialog?.kind === "scan" ? dialog : null;
  const finalizeDialog = dialog?.kind === "finalize" ? dialog : null;

  // An errored batch that never got as far as matching has nothing to review.
  if (batchStatus === "error" && loaded && scans.length === 0) return null;

  return (
    <VStack align="stretch" gap={3}>
      <HStack justify="space-between">
        <Heading size="sm">Review matches ({scans.length} exams)</Heading>
        {!summaryOpen && (
          <HStack gap={2}>
            {/* Opens the spot-check; nothing is written until its Yes (F11). */}
            <Button
              size="sm"
              variant="outline"
              onClick={actions.openSpotCheck}
              disabled={confidentCount === 0 || matchesFrozen || busy.confirmAll}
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
        <Text fontSize="xs" color="fg.error">
          Couldn&apos;t refresh the matches ({scansError}). What you see may be out of date.
        </Text>
      )}
      {rosterError && (
        <Text fontSize="xs" color="fg.error">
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
          <ScanTable
            rows={visibleRows}
            selectedScanId={selectedScanId}
            roster={roster}
            ctx={ctx}
            pendingAck={pendingAck}
            matchesFrozen={matchesFrozen}
            actions={actions}
            confirmButtonRef={confirmButtonRef}
          />
        </>
      )}
      <Flex>
        <Button size="xs" variant="ghost" onClick={actions.refresh}>
          Refresh
        </Button>
      </Flex>
      <DialogRoot
        open={scanDialog !== null}
        onOpenChange={(d) => {
          if (!d.open) actions.closeDialog();
        }}
        size="lg"
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Scan of exam #{(scanDialog?.examIndex ?? 0) + 1}</DialogTitle>
          </DialogHeader>
          <DialogCloseTrigger />
          <DialogBody pb={4}>
            {scanDialog?.error ? (
              <Text color="fg.error" fontSize="sm">
                Couldn&apos;t load the scan: {scanDialog.error}
              </Text>
            ) : scanDialog?.url ? (
              <Image
                src={scanDialog.url}
                alt={`Scanned page of exam #${scanDialog.examIndex + 1}`}
                maxW="100%"
                onError={actions.scanImageFailed}
              />
            ) : (
              <Spinner />
            )}
          </DialogBody>
        </DialogContent>
      </DialogRoot>
      <SpotCheckDialog
        rows={dialog?.kind === "spotCheck" ? dialog.rows : null}
        error={dialog?.kind === "spotCheck" ? dialog.error : null}
        busy={busy.confirmAll}
        onConfirm={() => void actions.confirmAllConfident()}
        onCancel={actions.closeDialog}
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
