"use client";

import { toaster } from "@/components/ui/toaster";
import { useStaffErrorRole } from "@/hooks/useStaffErrorRole";
import {
  buildCategorizeContext,
  confidentScans,
  countByCategory,
  eligibleForSubmission,
  needsAcknowledgment,
  reviewProgress,
  toReviewView,
  type CategorizeContext,
  type ConfidentScan,
  type RosterStudent,
  type ScanCategory,
  type ScanReviewView,
  type ScanRow
} from "@/lib/exam/scanReview";
import {
  confirmConfidentScans,
  confirmMatch,
  enqueueFinalize,
  findScanPage,
  loadRoster as fetchRoster,
  loadScans,
  setMatch,
  signScanPage,
  skipScan,
  unflagScan
} from "@/lib/exam/scanReviewData";
import { getUserFacingErrorMessage } from "@/lib/studentFacingErrorMessages";
import { createClient } from "@/utils/supabase/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const POLL_MS = 4000;

/**
 * The row waiting for "Confirm anyway" after a name mismatch, and what the instructor is
 * acknowledging: this student for this scanned name. A re-detected name or another pick needs a new
 * acknowledgment.
 */
export type PendingAcknowledgment = { id: number; profileId: string; detectedName: string | null };

/** One Confident scan as the spot-check lists it: what was read and who it goes to, no confidence. */
export type SpotCheckRow = { id: number; examIndex: number; detectedName: string | null; studentName: string | null };

/**
 * The dialog open over the scan table: the scan image, the "Confirm all" spot-check (S4), or the
 * finalize progress dialog (S8). The duplicate warning (S6) adds its own kind here in its ticket;
 * the review summary (S7) replaces the table instead of opening as a dialog.
 */
export type ScanReviewDialog =
  | { kind: "scan"; examIndex: number; url: string | null; error: string | null }
  | { kind: "spotCheck"; rows: SpotCheckRow[]; error: string | null }
  | { kind: "finalize"; submitting: boolean };

/** Which rows the table shows: one review category, or every row. */
export type CategoryFilter = ScanCategory | "all";

/** Everything the view can ask for. The view calls these and never talks to Supabase. */
export type ScanReviewActions = {
  /** Selects a scan, or clears the selection with null. */
  select(id: number | null): void;
  /** Selects the next shown scan in exam order; the first one when none is selected. */
  selectNext(): void;
  /** Selects the previous shown scan in exam order; the last one when none is selected. */
  selectPrev(): void;
  /** Shows only the scans in one review category, or every scan with "all". */
  setCategoryFilter(filter: CategoryFilter): void;
  /**
   * Confirms the scan's student. When the scanned name does not name that student, opens the
   * "Confirm anyway" prompt instead; confirming again with what was acknowledged writes it.
   */
  confirm(id: number, acknowledged?: Omit<PendingAcknowledgment, "id">): Promise<void>;
  /** Closes the "Confirm anyway" prompt on this row, writing nothing. */
  cancelAcknowledgment(id: number): void;
  /** Flags the scan (stored as skipped), which leaves it out of submission creation. */
  flag(id: number): Promise<void>;
  /** Removes the flag on a flagged scan, returning it to suggested or unmatched (SCRUM-15). */
  unflag(id: number): Promise<void>;
  /** Picks a student for the scan, or clears the pick with null. */
  assignStudent(id: number, profileId: string | null): Promise<void>;
  /** Opens the spot-check listing every Confident scan. Writes nothing (F11). */
  openSpotCheck(): void;
  /**
   * Confirms the scans the open spot-check lists, in one guarded update (F12). Runs once at a time:
   * a second call while one is out does nothing.
   */
  confirmAllConfident(): Promise<void>;
  /** Opens the scan image dialog for this scan. */
  viewScan(id: number): Promise<void>;
  /** Reports that the scan image in the open dialog failed to load. */
  scanImageFailed(): void;
  /** Opens the Review Summary view (S7) in place of the scan table (SCRUM-18). */
  openSummary(): void;
  /** Closes the Review Summary view (S7) and returns to the scan table; no-op while finalizing. */
  closeSummary(): void;
  /** Queues submission creation for every confirmed, unfinalized scan in the batch (SCRUM-19). */
  finalize(): Promise<void>;
  /** Closes the open dialog (never dismisses the finalize progress dialog while finalizing). */
  closeDialog(): void;
  /** Reloads the scans and the batch, and the roster if it failed to load. */
  refresh(): void;
};

export function useScanReview({
  batchId,
  classId,
  batchStatus,
  onBatchChanged,
  onAcknowledgmentClosed
}: {
  batchId: number;
  classId: number;
  /** The page's exam_scan_batches.status for this batch; scans reload whenever it changes. */
  batchStatus: string;
  /** Asks the page to reload the batch, after something here changed its status. */
  onBatchChanged: () => Promise<void> | void;
  /** Called after the "Confirm anyway" prompt on this row closes, so the view can move focus. */
  onAcknowledgmentClosed?: (id: number) => void;
}) {
  const errorRole = useStaffErrorRole();
  const [scans, setScans] = useState<ScanRow[]>([]);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [finalizeBusy, setFinalizeBusy] = useState(false);
  const [confirmAllBusy, setConfirmAllBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pendingAck, setPendingAck] = useState<PendingAcknowledgment | null>(null);
  const [dialog, setDialog] = useState<ScanReviewDialog | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [selectedScanId, setSelectedScanId] = useState<number | null>(null);
  const [scansError, setScansError] = useState<string | null>(null);
  // A failed roster load is not an empty roster: say so, and keep retrying until it loads.
  const [rosterError, setRosterError] = useState<string | null>(null);
  // The batch status Create/Finalize was clicked in, until the page reports a different one. If the
  // page's reload after Finalize fails or is superseded, batchStatus still says 'review' and
  // Finalize would be offered again, queueing every row a second time (#1262).
  const [queuedFrom, setQueuedFrom] = useState<string | null>(null);
  const queuedFromRef = useRef<string | null>(null);
  // Synchronous refs alongside state: two clicks in one frame both see finalizeBusy as false (#1262, I9).
  const latestBatchStatus = useRef(batchStatus);
  latestBatchStatus.current = batchStatus;
  const finalizeRunning = useRef(false);
  const finalizeDialogOpen = useRef(false);
  // Tracks an in-session finalization so S8 closes automatically on completed/error (SCRUM-19).
  const finalizingWatch = useRef<{ startedFrom: string; sawFinalizing: boolean } | null>(null);
  useEffect(() => {
    setQueuedFrom((q) => (q !== null && q !== batchStatus ? null : q));
    if (queuedFromRef.current !== null && queuedFromRef.current !== batchStatus) {
      queuedFromRef.current = null;
    }

    const watch = finalizingWatch.current;
    if (!watch) return;

    if (batchStatus === "finalizing") {
      watch.sawFinalizing = true;
      return;
    }

    // Ignore the status finalize started from until the batch actually transitions (e.g. retrying
    // finalize on an errored batch per #1270 before onBatchChanged reports "finalizing").
    if (!watch.sawFinalizing && batchStatus === watch.startedFrom) return;

    if (batchStatus === "completed") {
      finalizingWatch.current = null;
      finalizeDialogOpen.current = false;
      setDialog((d) => (d?.kind === "finalize" ? null : d));
      setSummaryOpen(false);
      setSummaryError(null);
      toaster.success({ title: "Submissions created" });
      return;
    }

    if (batchStatus === "error") {
      finalizingWatch.current = null;
      finalizeDialogOpen.current = false;
      setDialog((d) => (d?.kind === "finalize" ? null : d));
      setSummaryOpen(true);
      setSummaryError("Submission creation failed. Review the batch details and try again.");
      return;
    }

    if (watch.sawFinalizing) {
      finalizingWatch.current = null;
      finalizeDialogOpen.current = false;
      setDialog((d) => (d?.kind === "finalize" ? null : d));
      setSummaryOpen(true);
      setSummaryError("Submission creation did not complete. Check the batch status and try again.");
    }
  }, [batchStatus]);

  const acknowledgmentClosed = useRef(onAcknowledgmentClosed);
  useEffect(() => {
    acknowledgmentClosed.current = onAcknowledgmentClosed;
  }, [onAcknowledgmentClosed]);

  // Latest load wins, and nothing is written after unmount (see scans/page.tsx).
  const loadSeq = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const result = await loadScans(createClient(), batchId);
    if (!mounted.current || seq !== loadSeq.current) return;
    // A failed refresh keeps the last rows instead of emptying the table.
    setScansError(result.error);
    if (result.error !== null) return;
    setScans(result.data);
    setLoaded(true);
  }, [batchId]);

  // The roster does not change while the page is open, so a successful load is kept and not repeated
  // on every poll. A failed one is retried: by the poll below and by Refresh.
  const rosterSeq = useRef(0);
  const loadRoster = useCallback(async () => {
    const seq = ++rosterSeq.current;
    const result = await fetchRoster(createClient(), classId);
    if (!mounted.current || seq !== rosterSeq.current) return;
    setRosterError(result.error);
    if (result.error !== null) return;
    setRoster(result.data);
  }, [classId]);
  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  // Reload when the batch changes state, e.g. to completed while submissions were being created.
  useEffect(() => {
    void load();
  }, [load, batchStatus]);

  // While the worker creates submissions, rows change one at a time; follow them. Also keep polling
  // while the last load failed: otherwise a failed reload (e.g. the one when the batch turns
  // completed) would leave stale rows on screen with nothing scheduled to replace them.
  // A tick is skipped while the previous poll is still out: if each request takes longer than
  // POLL_MS, the next one would supersede it before it lands and nothing would ever update.
  const polling = useRef(false);
  const scansFailed = scansError !== null;
  const rosterFailed = rosterError !== null;
  useEffect(() => {
    if (batchStatus !== "finalizing" && !scansFailed && !rosterFailed) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible" || polling.current) return;
      polling.current = true;
      void Promise.all([load(), rosterFailed ? loadRoster() : undefined]).finally(() => {
        polling.current = false;
      });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [batchStatus, load, loadRoster, scansFailed, rosterFailed]);

  const ctx: CategorizeContext = useMemo(() => buildCategorizeContext(roster), [roster]);

  // The database refuses match edits once the batch is finalizing or completed
  // (exam_scanned_submission_freeze_match), so the page does not offer them either. An errored batch
  // is shown read-only too (#1270): its finalize messages may still be running, and the way back to
  // editing is Retry processing, which returns it to review.
  const matchesFrozen = batchStatus === "finalizing" || batchStatus === "completed" || batchStatus === "error";

  // What the view shows: every row with its category and without its confidence (SCRUM-5: staff
  // never see match_confidence), then only the rows in the chosen category.
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const reviewRows: ScanReviewView[] = useMemo(() => scans.map((scan) => toReviewView(scan, ctx)), [scans, ctx]);
  const categoryCounts = useMemo(() => countByCategory(reviewRows), [reviewRows]);
  // Counted over the whole batch, not the filtered rows: it says how much of the batch is reviewed.
  const progress = useMemo(() => reviewProgress(scans), [scans]);
  const visibleRows = useMemo(
    () => (categoryFilter === "all" ? reviewRows : reviewRows.filter((row) => row.category === categoryFilter)),
    [reviewRows, categoryFilter]
  );

  const assignStudent = useCallback(
    async (id: number, profileId: string | null) => {
      const row = scans.find((r) => r.id === id);
      if (!row) return;
      const result = await setMatch(createClient(), row, profileId);
      if (result.error !== null) {
        toaster.error({ title: "Update failed", description: result.error });
        return;
      }
      if (!result.applied) toaster.error({ title: "This exam changed while you were choosing. Check it again." });
      setPendingAck((p) => (p?.id === id ? null : p));
      await load();
    },
    [scans, load]
  );

  // The prompt on screen, for cancelAcknowledgment to compare against without a stale closure.
  const activePrompt = useRef<number | null>(null);
  useEffect(() => {
    activePrompt.current = pendingAck?.id ?? null;
  }, [pendingAck]);
  const cancelAcknowledgment = useCallback((id: number) => {
    // Only this row's prompt: a confirm that settles late must not close one opened on another row,
    // nor move focus away from it (the next Enter would then land on this row's Confirm).
    if (activePrompt.current !== id) return;
    setPendingAck((p) => (p?.id === id ? null : p));
    acknowledgmentClosed.current?.(id);
  }, []);

  const confirm = useCallback(
    async (id: number, acknowledged?: Omit<PendingAcknowledgment, "id">) => {
      const row = scans.find((r) => r.id === id);
      if (!row?.matched_profile_id) {
        toaster.error({ title: "Pick a student first" });
        return;
      }
      // A different name on the paper than the student picked needs a second, deliberate click (#1265).
      const stillAcknowledged =
        acknowledged?.profileId === row.matched_profile_id && acknowledged.detectedName === row.detected_name;
      if (!stillAcknowledged && needsAcknowledgment(row, ctx)) {
        setPendingAck({ id, profileId: row.matched_profile_id, detectedName: row.detected_name });
        return;
      }
      const result = await confirmMatch(createClient(), { ...row, matched_profile_id: row.matched_profile_id });
      if (acknowledged) cancelAcknowledgment(id);
      if (result.error !== null) {
        toaster.error({ title: "Confirm failed", description: result.error });
        return;
      }
      if (!result.applied) toaster.error({ title: "This exam's match changed. Check it again before confirming." });
      await load();
    },
    [scans, load, ctx, cancelAcknowledgment]
  );

  const flag = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!row || row.submission_id != null || matchesFrozen) return;
      const result = await skipScan(createClient(), row);
      if (result.error !== null) {
        toaster.error({ title: "Skip failed", description: result.error });
        return;
      }
      if (!result.applied) toaster.error({ title: "This exam changed before it was skipped. Check it again." });
      setPendingAck((p) => (p?.id === id ? null : p));
      await load();
    },
    [scans, matchesFrozen, load]
  );

  const unflag = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!row || row.submission_id != null || matchesFrozen || row.match_status !== "skipped") return;
      const result = await unflagScan(createClient(), row);
      if (result.error !== null) {
        toaster.error({ title: "Unflag failed", description: result.error });
        return;
      }
      if (!result.applied) toaster.error({ title: "This exam changed before it was unflagged. Check it again." });
      setPendingAck((p) => (p?.id === id ? null : p));
      await load();
    },
    [scans, matchesFrozen, load]
  );

  // Only the latest click may fill the dialog, and not after it was closed.
  const scanSeq = useRef(0);
  const viewScan = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!row || finalizeRunning.current || finalizeDialogOpen.current) return;
      const seq = ++scanSeq.current;
      setDialog({ kind: "scan", examIndex: row.exam_index, url: null, error: null });
      const supabase = createClient();
      const page = await findScanPage(supabase, row);
      if (seq !== scanSeq.current) return;
      if (page.error !== null) {
        setDialog({ kind: "scan", examIndex: row.exam_index, url: null, error: page.error });
        return;
      }
      const signed = await signScanPage(supabase, page.data);
      if (seq !== scanSeq.current) return;
      setDialog({ kind: "scan", examIndex: row.exam_index, url: signed.url, error: signed.error });
    },
    [scans]
  );
  const scanImageFailed = useCallback(() => {
    setDialog((d) => (d?.kind === "scan" ? { ...d, url: null, error: "The image did not load." } : d));
  }, []);
  // The rows the open spot-check lists, with the stored fields its guarded update needs. Kept out of
  // the dialog state so the view never holds a confidence. Yes confirms these rows, the ones the
  // reviewer was shown, not whatever is Confident by the time Yes is pressed.
  const spotChecked = useRef<ConfidentScan[]>([]);
  // A ref as well as state: two clicks in one frame both see confirmAllBusy as false.
  const confirmAllRunning = useRef(false);

  const openSpotCheck = useCallback(() => {
    if (matchesFrozen || finalizeRunning.current || finalizeDialogOpen.current) return;
    const rows = confidentScans(scans, ctx);
    if (rows.length === 0) return;
    spotChecked.current = rows;
    setDialog({
      kind: "spotCheck",
      error: null,
      rows: rows.map((r) => ({
        id: r.id,
        examIndex: r.exam_index,
        detectedName: r.detected_name,
        studentName: ctx.rosterName(r.matched_profile_id)
      }))
    });
  }, [matchesFrozen, scans, ctx]);

  const confirmAllConfident = useCallback(async () => {
    if (confirmAllRunning.current) return;
    const rows = spotChecked.current;
    if (rows.length === 0) return;
    confirmAllRunning.current = true;
    setConfirmAllBusy(true);
    try {
      const result = await confirmConfidentScans(createClient(), rows);
      if (result.error !== null) {
        // Kept open with the reason, so the reviewer sees nothing was confirmed (I10).
        setDialog((d) => (d?.kind === "spotCheck" ? { ...d, error: result.error } : d));
        return;
      }
      spotChecked.current = [];
      setDialog((d) => (d?.kind === "spotCheck" ? null : d));
      if (result.confirmed === rows.length) {
        toaster.success({ title: `Confirmed ${result.confirmed} exam(s)` });
      } else {
        toaster.error({
          title: `Confirmed ${result.confirmed} of ${rows.length} exam(s)`,
          description: "The others changed after the spot-check opened. Check them again."
        });
      }
    } finally {
      confirmAllRunning.current = false;
      setConfirmAllBusy(false);
      await load();
    }
  }, [load]);

  const openSummary = useCallback(() => {
    if (confirmAllRunning.current || finalizeRunning.current || finalizeDialogOpen.current) return;
    scanSeq.current++;
    spotChecked.current = [];
    setDialog((d) => (d?.kind === "finalize" ? d : null));
    setSummaryError(null);
    setSummaryOpen(true);
  }, []);

  const closeSummary = useCallback(() => {
    if (finalizeRunning.current || finalizeDialogOpen.current) return;
    setSummaryOpen(false);
    setSummaryError(null);
  }, []);

  const closeDialog = useCallback(() => {
    // The spot-check stays open while its update is out, and finalize stays open until the batch settles.
    if (confirmAllRunning.current || finalizeRunning.current || finalizeDialogOpen.current) return;
    scanSeq.current++; // a response still on its way must not reopen it
    spotChecked.current = [];
    setDialog((d) => (d?.kind === "finalize" ? d : null));
  }, []);

  // Rows that are not FINALIZED, not rows without a submission id: see eligibleForSubmission.
  const unfinalizedCount = eligibleForSubmission(scans).length;

  const finalize = useCallback(async () => {
    if (
      finalizeRunning.current ||
      batchStatus === "finalizing" ||
      batchStatus === "completed" ||
      queuedFromRef.current === batchStatus ||
      unfinalizedCount === 0
    ) {
      return;
    }
    finalizeRunning.current = true;
    finalizeDialogOpen.current = true;
    scanSeq.current++;
    spotChecked.current = [];
    setFinalizeBusy(true);
    setSummaryError(null);
    setDialog({ kind: "finalize", submitting: true });
    try {
      const queued = await enqueueFinalize(createClient(), batchId);
      if (!mounted.current) return;
      if (queued > 0) {
        const currentStatus = latestBatchStatus.current;
        if (currentStatus === "completed") {
          finalizingWatch.current = null;
          finalizeDialogOpen.current = false;
          setDialog((d) => (d?.kind === "finalize" ? null : d));
          setSummaryOpen(false);
          setSummaryError(null);
          toaster.success({ title: "Submissions created" });
        } else if (currentStatus === "error" && batchStatus !== "error") {
          finalizingWatch.current = null;
          finalizeDialogOpen.current = false;
          setDialog((d) => (d?.kind === "finalize" ? null : d));
          setSummaryOpen(true);
          setSummaryError("Submission creation failed. Review the batch details and try again.");
        } else {
          // Only a call that queued work moves the batch to 'finalizing'. Keep S8 open until
          // batchStatus settles to 'completed' or 'error' (SCRUM-19).
          queuedFromRef.current = currentStatus;
          setQueuedFrom(currentStatus);
          finalizingWatch.current = { startedFrom: currentStatus, sawFinalizing: currentStatus === "finalizing" };
          setDialog({ kind: "finalize", submitting: false });
        }
      } else {
        finalizingWatch.current = null;
        finalizeDialogOpen.current = false;
        setDialog((d) => (d?.kind === "finalize" ? null : d));
      }
      // The RPC moved the batch to 'finalizing'. Reload here and in the parent, so the page shows
      // that and starts polling, instead of the review state it had before the click (#1262).
      // Awaited, so Finalize stays disabled until the parent has seen 'finalizing'; otherwise a
      // second click in that gap queues every row again.
      await load();
      await onBatchChanged();
    } catch (e) {
      if (!mounted.current) return;
      finalizingWatch.current = null;
      finalizeDialogOpen.current = false;
      setDialog((d) => (d?.kind === "finalize" ? null : d));
      setSummaryOpen(true);
      const msg = getUserFacingErrorMessage(e, { role: errorRole });
      setSummaryError(msg);
      toaster.error({ title: "Finalize failed", description: msg });
      // A refusal usually means this screen is out of date, for example another grader's Retry
      // processing is running. Reload so the page shows the batch as it is now.
      await load();
      await onBatchChanged();
    } finally {
      finalizeRunning.current = false;
      if (mounted.current) setFinalizeBusy(false);
    }
  }, [batchId, batchStatus, unfinalizedCount, load, onBatchChanged, errorRole]);

  const refresh = useCallback(() => {
    // The batch too, so its badge and frozen state agree with the rows (#1262 step 5).
    void load();
    void onBatchChanged();
    if (rosterError) void loadRoster();
  }, [load, onBatchChanged, rosterError, loadRoster]);

  // Arrow-key movement walks the rows on screen, so it never lands on one the filter hides.
  const selectNext = useCallback(() => {
    setSelectedScanId((current) => {
      if (visibleRows.length === 0) return current;
      const i = visibleRows.findIndex((r) => r.id === current);
      return i === -1 ? visibleRows[0].id : visibleRows[Math.min(i + 1, visibleRows.length - 1)].id;
    });
  }, [visibleRows]);
  const selectPrev = useCallback(() => {
    setSelectedScanId((current) => {
      if (visibleRows.length === 0) return current;
      const i = visibleRows.findIndex((r) => r.id === current);
      return i === -1 ? visibleRows[visibleRows.length - 1].id : visibleRows[Math.max(i - 1, 0)].id;
    });
  }, [visibleRows]);
  // A scan the filter hides is not selected: nothing on screen is highlighted, and the next action
  // cannot land on a row the instructor cannot see. This covers a confirmed row leaving a filtered view.
  const shownSelectedId = visibleRows.some((r) => r.id === selectedScanId) ? selectedScanId : null;

  const actions: ScanReviewActions = useMemo(
    () => ({
      select: setSelectedScanId,
      selectNext,
      selectPrev,
      setCategoryFilter,
      confirm,
      cancelAcknowledgment,
      flag,
      unflag,
      assignStudent,
      openSpotCheck,
      confirmAllConfident,
      viewScan,
      scanImageFailed,
      openSummary,
      closeSummary,
      finalize,
      closeDialog,
      refresh
    }),
    [
      selectNext,
      selectPrev,
      confirm,
      cancelAcknowledgment,
      flag,
      unflag,
      assignStudent,
      openSpotCheck,
      confirmAllConfident,
      viewScan,
      scanImageFailed,
      openSummary,
      closeSummary,
      finalize,
      closeDialog,
      refresh
    ]
  );

  const confirmedCount = scans.filter((r) => r.match_status === "confirmed").length;
  const needStudentCount = scans.filter((r) => !r.matched_profile_id && r.match_status !== "skipped").length;
  const flaggedCount = categoryCounts.flagged;
  const createdCount = categoryCounts.created;
  const unreviewedCount = categoryCounts.needs_attention + categoryCounts.confident;
  // Errored batches freeze match edits (matchesFrozen) but still allow finishing confirmed,
  // unfinalized exams without retrying (#1270). Finalizing and completed batches cannot finalize.
  const canFinalize =
    !finalizeBusy &&
    batchStatus !== "finalizing" &&
    batchStatus !== "completed" &&
    queuedFrom !== batchStatus &&
    unfinalizedCount > 0;

  return {
    scans,
    /** Every scan in the batch with its category and without confidence (unfiltered, for S7). */
    reviewRows,
    /** The rows the table shows: the chosen category only, with categories and without confidence. */
    visibleRows,
    categoryFilter,
    categoryCounts,
    /** Reviewed (Validated, Flagged or Created) scans out of every scan in the batch. */
    progress,
    /** How many scans "Confirm all" would offer: the Confident category. */
    confidentCount: categoryCounts.confident,
    roster,
    ctx,
    loaded,
    scansError,
    rosterError,
    busy: { finalize: finalizeBusy, confirmAll: confirmAllBusy },
    pendingAck,
    dialog,
    summaryOpen,
    summaryError,
    /** The selected scan, or null when none is selected or the filter hides it. */
    selectedScanId: shownSelectedId,
    unfinalizedCount,
    confirmedCount,
    needStudentCount,
    flaggedCount,
    createdCount,
    unreviewedCount,
    matchesFrozen,
    canFinalize,
    actions
  };
}
