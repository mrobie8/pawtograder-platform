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
  loadRoster as fetchRoster,
  loadScans,
  reassignStudent,
  setMatch,
  skipScan,
  unconfirmScan,
  unflagScan
} from "@/lib/exam/scanReviewData";
import { findDuplicate } from "@/lib/exam/scanDuplicates";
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
 * finalize progress dialog (S8). The duplicate warning (S6) is the fourth kind;
 * the review summary (S7) replaces the table instead of opening as a dialog.
 */
export type ScanReviewDialog =
  | { kind: "scan"; examIndex: number; scanId: number }
  | { kind: "spotCheck"; rows: SpotCheckRow[]; error: string | null }
  | { kind: "finalize"; submitting: boolean }
  | {
      /** The duplicate-student warning (S6): `studentName` is already confirmed on exam #`otherExamIndex`+1. */
      kind: "duplicate";
      scanId: number;
      examIndex: number;
      otherScanId: number;
      otherExamIndex: number;
      profileId: string;
      studentName: string | null;
      /** What Yes does to this exam after clearing the other: pick the student, or confirm them. */
      then: "assign" | "confirm";
      error: string | null;
    };

/** Which rows the table shows: one review category, or every row. */
export type CategoryFilter = ScanCategory | "all";

/** The mutation in flight for a single row. Other rows remain independently reviewable. */
export type RowAction = "assign" | "confirm" | "unconfirm" | "flag" | "unflag";

function isMatchFrozen(status: string) {
  return status === "finalizing" || status === "completed" || status === "error";
}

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
  /** Takes back a Validated scan's confirmation, keeping its student, so it is Needs Attention again. */
  unconfirm(id: number): Promise<void>;
  /** Closes the "Confirm anyway" prompt on this row, writing nothing. */
  cancelAcknowledgment(id: number): void;
  /** Flags the scan (stored as skipped), which leaves it out of submission creation. */
  flag(id: number): Promise<void>;
  /** Removes the flag on a flagged scan, returning it to suggested or unmatched (SCRUM-15). */
  unflag(id: number): Promise<void>;
  /** Picks a student for the scan, or clears the pick with null. */
  assignStudent(id: number, profileId: string | null): Promise<void>;
  /** Yes in the duplicate warning: moves the student here from the other exam (F8). */
  reassignDuplicate(): Promise<void>;
  /** Opens the spot-check listing every Confident scan. Writes nothing (F11). */
  openSpotCheck(): void;
  /**
   * Confirms the scans the open spot-check lists, in one guarded update (F12). Runs once at a time:
   * a second call while one is out does nothing.
   */
  confirmAllConfident(): Promise<void>;
  /** Opens the scan image dialog for this scan. */
  viewScan(id: number): void;
  /** Opens the Review Summary view (S7) in place of the scan table (SCRUM-18). */
  openSummary(): void;
  /** Closes the Review Summary view (S7) and returns to the scan table; no-op while finalizing. */
  closeSummary(): void;
  /** Queues submission creation for every confirmed, unfinalized scan in the batch (SCRUM-19). */
  finalize(): Promise<void>;
  /** Closes the open dialog (never dismisses the finalize progress dialog while finalizing). */
  closeDialog(): void;
  /** Reloads the scans and the batch, and the roster if it failed to load. */
  refresh(): Promise<void>;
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
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const [rowBusy, setRowBusy] = useState<Partial<Record<number, RowAction>>>({});
  const [refreshing, setRefreshing] = useState(false);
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
  const confirmAllRunning = useRef(false);
  const rowActionsRunning = useRef(new Map<number, RowAction>());
  const refreshRunning = useRef(false);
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
    try {
      const result = await loadScans(createClient(), batchId);
      if (!mounted.current || seq !== loadSeq.current) return;
      // A failed refresh keeps the last rows instead of emptying the table.
      setScansError(result.error);
      if (result.error !== null) return;
      setScans(result.data);
      setLoaded(true);
    } catch (error) {
      if (mounted.current && seq === loadSeq.current) {
        setScansError(getUserFacingErrorMessage(error, { role: errorRole }));
      }
    }
  }, [batchId, errorRole]);

  // The roster does not change while the page is open, so a successful load is kept and not repeated
  // on every poll. A failed one is retried: by the poll below and by Refresh.
  const rosterSeq = useRef(0);
  const loadRoster = useCallback(async () => {
    const seq = ++rosterSeq.current;
    try {
      const result = await fetchRoster(createClient(), classId);
      if (!mounted.current || seq !== rosterSeq.current) return;
      setRosterError(result.error);
      if (result.error !== null) return;
      setRoster(result.data);
      setRosterLoaded(true);
    } catch (error) {
      if (mounted.current && seq === rosterSeq.current) {
        setRosterError(getUserFacingErrorMessage(error, { role: errorRole }));
      }
    }
  }, [classId, errorRole]);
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
  const matchesFrozen = isMatchFrozen(batchStatus);
  const editsBlocked =
    matchesFrozen ||
    finalizeBusy ||
    confirmAllBusy ||
    queuedFrom === batchStatus ||
    dialog?.kind === "finalize" ||
    dialog?.kind === "duplicate" ||
    !loaded ||
    scansError !== null;
  const canPickStudent = rosterLoaded && rosterError === null;

  // Check the latest status even when called from a stale event handler or a keyboard shortcut.
  const canEditBatch = useCallback(
    () =>
      !isMatchFrozen(latestBatchStatus.current) &&
      !finalizeRunning.current &&
      !finalizeDialogOpen.current &&
      queuedFromRef.current !== latestBatchStatus.current &&
      !confirmAllRunning.current &&
      loaded &&
      scansError === null,
    [loaded, scansError]
  );
  const canEditRow = useCallback(
    (row: ScanRow | undefined): row is ScanRow =>
      !!row && row.submission_id == null && canEditBatch() && !rowActionsRunning.current.has(row.id),
    [canEditBatch]
  );

  // Claim synchronously, before React renders disabled controls. Keep the lock through the reload.
  const runRowAction = useCallback(
    async (id: number, action: RowAction, errorTitle: string, write: () => Promise<void>) => {
      if (rowActionsRunning.current.has(id)) return;
      rowActionsRunning.current.set(id, action);
      setRowBusy(Object.fromEntries(rowActionsRunning.current));
      try {
        await write();
      } catch (error) {
        toaster.error({ title: errorTitle, description: getUserFacingErrorMessage(error, { role: errorRole }) });
      } finally {
        rowActionsRunning.current.delete(id);
        if (mounted.current) setRowBusy(Object.fromEntries(rowActionsRunning.current));
      }
    },
    [errorRole]
  );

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

  // Opens the duplicate warning when another confirmed exam holds this student; writes nothing.
  const openDuplicateWarning = useCallback(
    (row: ScanRow, profileId: string | null, then: "assign" | "confirm") => {
      const other = findDuplicate(scans, row.id, profileId);
      if (!other || !profileId) return false;
      setDialog({
        kind: "duplicate",
        scanId: row.id,
        examIndex: row.exam_index,
        otherScanId: other.id,
        otherExamIndex: other.exam_index,
        profileId,
        studentName: ctx.rosterName(profileId),
        then,
        error: null
      });
      return true;
    },
    [scans, ctx]
  );

  const assignStudent = useCallback(
    async (id: number, profileId: string | null) => {
      const row = scans.find((r) => r.id === id);
      if (!canEditRow(row) || !canPickStudent || row.matched_profile_id === profileId) return;
      // A student already confirmed on another exam: warn before anything changes (F7).
      if (openDuplicateWarning(row, profileId, "assign")) return;
      await runRowAction(id, "assign", "Update failed", async () => {
        const result = await setMatch(createClient(), row, profileId);
        if (result.error !== null) {
          toaster.error({ title: "Update failed", description: result.error });
          return;
        }
        if (!result.applied) toaster.error({ title: "This exam changed while you were choosing. Check it again." });
        setPendingAck((p) => (p?.id === id ? null : p));
        await load();
      });
    },
    [scans, load, canEditRow, canPickStudent, runRowAction, openDuplicateWarning]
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
      if (!canEditRow(row) || !canPickStudent) return;
      if (!row.matched_profile_id) {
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
      const profileId = row.matched_profile_id;
      // Confirming a student another exam already holds: warn first (F7). Skips the acknowledgment
      // prompt only until Yes; reassigning then confirms this exam as shown.
      if (openDuplicateWarning(row, profileId, "confirm")) return;
      await runRowAction(id, "confirm", "Confirm failed", async () => {
        const result = await confirmMatch(createClient(), { ...row, matched_profile_id: profileId });
        if (result.error !== null) {
          toaster.error({ title: "Confirm failed", description: result.error });
          return;
        }
        if (acknowledged) cancelAcknowledgment(id);
        if (!result.applied) toaster.error({ title: "This exam's match changed. Check it again before confirming." });
        await load();
      });
    },
    [scans, load, ctx, cancelAcknowledgment, canEditRow, canPickStudent, runRowAction, openDuplicateWarning]
  );

  const unconfirm = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!canEditRow(row) || row.match_status !== "confirmed" || row.finalized_at != null) return;
      await runRowAction(id, "unconfirm", "Unconfirm failed", async () => {
        const result = await unconfirmScan(createClient(), row);
        if (result.error !== null) {
          toaster.error({ title: "Unconfirm failed", description: result.error });
          return;
        }
        if (!result.applied) toaster.error({ title: "This exam changed before it was unconfirmed. Check it again." });
        await load();
      });
    },
    [scans, canEditRow, runRowAction, load]
  );

  const flag = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!canEditRow(row) || row.match_status === "skipped") return;
      await runRowAction(id, "flag", "Skip failed", async () => {
        const result = await skipScan(createClient(), row);
        if (result.error !== null) {
          toaster.error({ title: "Skip failed", description: result.error });
          return;
        }
        if (!result.applied) toaster.error({ title: "This exam changed before it was skipped. Check it again." });
        setPendingAck((p) => (p?.id === id ? null : p));
        await load();
      });
    },
    [scans, canEditRow, runRowAction, load]
  );

  const unflag = useCallback(
    async (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!canEditRow(row) || row.match_status !== "skipped") return;
      await runRowAction(id, "unflag", "Unflag failed", async () => {
        const result = await unflagScan(createClient(), row);
        if (result.error !== null) {
          toaster.error({ title: "Unflag failed", description: result.error });
          return;
        }
        if (!result.applied) toaster.error({ title: "This exam changed before it was unflagged. Check it again." });
        setPendingAck((p) => (p?.id === id ? null : p));
        await load();
      });
    },
    [scans, canEditRow, runRowAction, load]
  );

  // Yes in the duplicate warning (F8). The two writes are guarded but not atomic; see reassignStudent.
  const reassignDuplicate = useCallback(async () => {
    if (dialog?.kind !== "duplicate") return;
    const warning = dialog;
    const row = scans.find((r) => r.id === warning.scanId);
    const other = scans.find((r) => r.id === warning.otherScanId);
    if (!row || !other || row.submission_id != null || other.submission_id != null) {
      setDialog({ ...warning, error: "These exams changed. Close this and check them again." });
      return;
    }
    if (!canPickStudent || isMatchFrozen(latestBatchStatus.current)) return;
    await runRowAction(row.id, warning.then === "confirm" ? "confirm" : "assign", "Reassign failed", async () => {
      const supabase = createClient();
      const result = await reassignStudent(supabase, other, () =>
        warning.then === "confirm"
          ? confirmMatch(supabase, { ...row, matched_profile_id: warning.profileId })
          : setMatch(supabase, row, warning.profileId)
      );
      if (result.status === "nothing_changed") {
        // Nothing was written: stay in the dialog and say so.
        setDialog({ ...warning, error: result.error });
        return;
      }
      setDialog(null);
      setPendingAck((p) => (p?.id === row.id ? null : p));
      if (result.status === "half_done") {
        toaster.error({
          title: "The student is now on neither exam",
          description: `${warning.studentName ?? "The student"} was cleared from exam #${warning.otherExamIndex + 1}, but could not be set on exam #${warning.examIndex + 1} (${result.error}). The list was reloaded; pick the student again.`
        });
      }
      await load();
    });
  }, [dialog, scans, canPickStudent, runRowAction, load]);

  // ScanPreview owns its asynchronous image load and cancels it when the dialog closes.
  const viewScan = useCallback(
    (id: number) => {
      const row = scans.find((r) => r.id === id);
      if (!row || confirmAllRunning.current || finalizeRunning.current || finalizeDialogOpen.current) return;
      setDialog({ kind: "scan", examIndex: row.exam_index, scanId: id });
    },
    [scans]
  );
  // The rows the open spot-check lists, with the stored fields its guarded update needs. Kept out of
  // the dialog state so the view never holds a confidence. Yes confirms these rows, the ones the
  // reviewer was shown, not whatever is Confident by the time Yes is pressed.
  const spotChecked = useRef<ConfidentScan[]>([]);

  const openSpotCheck = useCallback(() => {
    if (!canEditBatch() || !canPickStudent || rowActionsRunning.current.size > 0) return;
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
  }, [canEditBatch, canPickStudent, scans, ctx]);

  const confirmAllConfident = useCallback(async () => {
    if (!canEditBatch() || !canPickStudent || rowActionsRunning.current.size > 0) return;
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
    } catch (error) {
      const message = getUserFacingErrorMessage(error, { role: errorRole });
      setDialog((d) => (d?.kind === "spotCheck" ? { ...d, error: message } : d));
    } finally {
      await load();
      confirmAllRunning.current = false;
      if (mounted.current) setConfirmAllBusy(false);
    }
  }, [load, canEditBatch, canPickStudent, errorRole]);

  const openSummary = useCallback(() => {
    if (
      rowActionsRunning.current.size > 0 ||
      confirmAllRunning.current ||
      finalizeRunning.current ||
      finalizeDialogOpen.current
    )
      return;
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
    spotChecked.current = [];
    setDialog((d) => (d?.kind === "finalize" ? d : null));
  }, []);

  // Rows that are not FINALIZED, not rows without a submission id: see eligibleForSubmission.
  const unfinalizedCount = eligibleForSubmission(scans).length;

  // Keep a failed status refresh distinct from a failed write. A successful enqueue must not
  // reopen Finalize or be reported as rejected just because the subsequent batch read failed.
  const reloadBatch = useCallback(async () => {
    try {
      await onBatchChanged();
    } catch (error) {
      toaster.error({ title: "Refresh failed", description: getUserFacingErrorMessage(error, { role: errorRole }) });
    }
  }, [onBatchChanged, errorRole]);

  const finalize = useCallback(async () => {
    if (
      finalizeRunning.current ||
      confirmAllRunning.current ||
      rowActionsRunning.current.size > 0 ||
      !loaded ||
      scansError !== null ||
      latestBatchStatus.current === "finalizing" ||
      latestBatchStatus.current === "completed" ||
      queuedFromRef.current === latestBatchStatus.current ||
      unfinalizedCount === 0
    ) {
      return;
    }
    finalizeRunning.current = true;
    finalizeDialogOpen.current = true;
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
    } catch (e) {
      if (!mounted.current) return;
      finalizingWatch.current = null;
      finalizeDialogOpen.current = false;
      setDialog((d) => (d?.kind === "finalize" ? null : d));
      setSummaryOpen(true);
      const msg = getUserFacingErrorMessage(e, { role: errorRole });
      setSummaryError(msg);
      toaster.error({ title: "Finalize failed", description: msg });
    } finally {
      // A successful enqueue moved the batch to finalizing; a refusal may mean the screen is stale.
      // In either case reload, keeping the action locked until both reads have settled.
      if (mounted.current) {
        await load();
        await reloadBatch();
      }
      finalizeRunning.current = false;
      if (mounted.current) setFinalizeBusy(false);
    }
  }, [batchId, batchStatus, unfinalizedCount, load, reloadBatch, errorRole, loaded, scansError]);

  const refresh = useCallback(async () => {
    if (refreshRunning.current) return;
    refreshRunning.current = true;
    setRefreshing(true);
    try {
      // The batch too, so its badge and frozen state agree with the rows (#1262 step 5).
      await Promise.all([load(), reloadBatch(), !rosterLoaded || rosterError ? loadRoster() : undefined]);
    } finally {
      refreshRunning.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }, [load, reloadBatch, rosterLoaded, rosterError, loadRoster]);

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
      unconfirm,
      cancelAcknowledgment,
      flag,
      unflag,
      assignStudent,
      reassignDuplicate,
      openSpotCheck,
      confirmAllConfident,
      viewScan,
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
      unconfirm,
      cancelAcknowledgment,
      flag,
      unflag,
      assignStudent,
      reassignDuplicate,
      openSpotCheck,
      confirmAllConfident,
      viewScan,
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
    loaded &&
    scansError === null &&
    !finalizeBusy &&
    !confirmAllBusy &&
    Object.keys(rowBusy).length === 0 &&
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
    rosterLoaded,
    canPickStudent,
    editsBlocked,
    busy: { finalize: finalizeBusy, confirmAll: confirmAllBusy, rows: rowBusy, refresh: refreshing },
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
