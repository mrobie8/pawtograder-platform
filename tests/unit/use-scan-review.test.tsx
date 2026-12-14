/**
 * Scan & Match redesign: the useScanReview controller hook. Confirm, pick, Skip and Create are covered
 * through MatchReview by the issue-1262, issue-1265 and issue-1270 tests; this file covers selection,
 * the actions other tickets will build, and that the view itself never talks to Supabase.
 */
import { readFileSync } from "fs";
import path from "path";
import { act, renderHook, waitFor } from "@testing-library/react";

// One scan in each of three categories: #1 Needs Attention, #2 Validated, #3 Flagged.
type MockRow = {
  id: number;
  exam_id: number;
  exam_index: number;
  detected_name: string | null;
  detected_sis_id: string | null;
  matched_profile_id: string | null;
  match_confidence: number | null;
  match_status: string;
  submission_id: number | null;
  finalized_at: string | null;
};

type Op = [string, ...unknown[]];
type QueryResult = { data: unknown; error: { message: string } | null };

function defaultRows(): MockRow[] {
  const mockStatuses = ["unmatched", "confirmed", "skipped"];
  return [1, 2, 3].map((id) => ({
    id,
    exam_id: 10,
    exam_index: id - 1,
    detected_name: null,
    detected_sis_id: null,
    matched_profile_id: id === 1 ? null : `student-${id}`,
    match_confidence: id === 1 ? null : 1,
    match_status: mockStatuses[id - 1],
    submission_id: null,
    finalized_at: null
  }));
}

let mockRows: MockRow[] = defaultRows();
let mockRoster: unknown[] = [];
const mockWrites: Op[][] = [];
let mockWriteResult: () => Promise<QueryResult> = async () => ({ data: [{ id: 1 }], error: null });
const mockRpc = jest.fn();

function mockChain(table: string) {
  const ops: Op[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "order", "update", "limit", "maybeSingle"])
    chain[method] = (...args: unknown[]) => {
      ops.push([method, ...args]);
      return chain;
    };
  // A fresh copy per request, as Supabase returns: the hook must see a change to mockRows on reload.
  chain.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => {
    if (ops.some(([m]) => m === "update")) {
      mockWrites.push(ops);
      return mockWriteResult().then(resolve, reject);
    }
    const data = table === "user_roles" ? mockRoster : mockRows.map((row) => ({ ...row }));
    return Promise.resolve({ data, error: null }).then(resolve, reject);
  };
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => mockChain(table),
    rpc: (...args: unknown[]) => mockRpc(...args),
    storage: {
      from: () => ({
        createSignedUrl: jest.fn(async () => ({ data: { signedUrl: "https://signed" }, error: null }))
      })
    }
  })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));

import { toaster } from "@/components/ui/toaster";
import { useScanReview } from "@/hooks/useScanReview";

const mockToaster = toaster as unknown as { success: jest.Mock; error: jest.Mock };

beforeEach(() => {
  mockRows = defaultRows();
  mockRoster = [];
  mockWrites.length = 0;
  mockWriteResult = async () => ({ data: [{ id: 1 }], error: null });
  mockRpc.mockReset();
  mockToaster.success.mockReset();
  mockToaster.error.mockReset();
});

async function renderLoaded(batchStatus = "review", onBatchChanged: () => Promise<void> | void = jest.fn()) {
  const hook = renderHook(
    ({ status }: { status: string }) => useScanReview({ batchId: 5, classId: 7, batchStatus: status, onBatchChanged }),
    { initialProps: { status: batchStatus } }
  );
  await waitFor(() => {
    expect(hook.result.current.loaded).toBe(true);
    expect(hook.result.current.rosterLoaded).toBe(true);
    expect(hook.result.current.scans).toHaveLength(mockRows.length);
  });
  return hook;
}

describe("selection", () => {
  it("starts with no scan selected, and select picks one or clears it", async () => {
    const { result } = await renderLoaded();
    expect(result.current.selectedScanId).toBeNull();
    act(() => result.current.actions.select(2));
    expect(result.current.selectedScanId).toBe(2);
    act(() => result.current.actions.select(null));
    expect(result.current.selectedScanId).toBeNull();
  });

  it("moves to the next and previous scan in exam order, and stops at either end", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.selectNext());
    expect(result.current.selectedScanId).toBe(1);
    act(() => result.current.actions.selectNext());
    act(() => result.current.actions.selectNext());
    act(() => result.current.actions.selectNext());
    expect(result.current.selectedScanId).toBe(3);
    act(() => result.current.actions.selectPrev());
    expect(result.current.selectedScanId).toBe(2);
    act(() => result.current.actions.select(1));
    act(() => result.current.actions.selectPrev());
    expect(result.current.selectedScanId).toBe(1);
  });

  it("starts from the last scan when moving back with nothing selected", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.selectPrev());
    expect(result.current.selectedScanId).toBe(3);
  });
});

describe("category filter (I1)", () => {
  it("shows every scan with its category, and no confidence, until a category is chosen", async () => {
    const { result } = await renderLoaded();
    expect(result.current.categoryFilter).toBe("all");
    expect(result.current.visibleRows.map((r) => [r.id, r.category])).toEqual([
      [1, "needs_attention"],
      [2, "validated"],
      [3, "flagged"]
    ]);
    for (const row of result.current.visibleRows) expect(row).not.toHaveProperty("match_confidence");
    expect(result.current.categoryCounts).toEqual({
      needs_attention: 1,
      confident: 0,
      validated: 1,
      flagged: 1,
      created: 0
    });
  });

  it("shows only the chosen category, and all of them again with 'all'", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.setCategoryFilter("validated"));
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([2]);
    act(() => result.current.actions.setCategoryFilter("confident"));
    expect(result.current.visibleRows).toEqual([]);
    act(() => result.current.actions.setCategoryFilter("all"));
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it("reports no selection while the filter hides the selected scan, and the selection back after", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.select(2));
    act(() => result.current.actions.setCategoryFilter("flagged"));
    expect(result.current.selectedScanId).toBeNull();
    act(() => result.current.actions.setCategoryFilter("all"));
    expect(result.current.selectedScanId).toBe(2);
  });

  it("moves the selection only through the scans the filter shows", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.setCategoryFilter("flagged"));
    act(() => result.current.actions.selectNext());
    expect(result.current.selectedScanId).toBe(3);
    act(() => result.current.actions.selectPrev());
    expect(result.current.selectedScanId).toBe(3);
  });
});

describe("review progress (I3, I7)", () => {
  it("counts the Validated and Flagged scans out of the batch", async () => {
    const { result } = await renderLoaded();
    expect(result.current.progress).toEqual({ reviewed: 2, total: 3 });
  });

  it("counts the whole batch, whatever the filter shows", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.actions.setCategoryFilter("needs_attention"));
    expect(result.current.progress).toEqual({ reviewed: 2, total: 3 });
  });

  it("goes up when the reloaded rows show another decision", async () => {
    const { result } = await renderLoaded();
    const before = mockRows[0].match_status;
    mockRows[0].match_status = "confirmed";
    try {
      await act(() => result.current.actions.refresh());
      await waitFor(() => expect(result.current.progress).toEqual({ reviewed: 3, total: 3 }));
    } finally {
      mockRows[0].match_status = before;
    }
  });
});

describe("Confirm all (SCRUM-17)", () => {
  it("opens nothing and writes nothing when no scan is Confident", async () => {
    const { result } = await renderLoaded();
    expect(result.current.confidentCount).toBe(0);
    act(() => result.current.actions.openSpotCheck());
    expect(result.current.dialog).toBeNull();
    await act(() => result.current.actions.confirmAllConfident());
    expect(result.current.busy.confirmAll).toBe(false);
  });
});

describe("Flag and Unflag (SCRUM-15)", () => {
  it("flags an eligible scan and reloads, refusing created rows and frozen batches", async () => {
    mockRows = [
      ...defaultRows(),
      {
        id: 4,
        exam_id: 10,
        exam_index: 3,
        detected_name: "Done",
        detected_sis_id: null,
        matched_profile_id: "student-4",
        match_confidence: 1,
        match_status: "confirmed",
        submission_id: 99,
        finalized_at: "2026-12-10T00:00:00Z"
      }
    ];
    const { result, rerender } = await renderLoaded();
    await act(() => result.current.actions.flag(4));
    expect(mockWrites).toHaveLength(0);

    await act(() => result.current.actions.flag(1));
    expect(mockWrites).toHaveLength(1);
    expect(mockWrites[0]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "skipped" }],
        ["eq", "id", 1]
      ])
    );

    await act(async () => {
      rerender({ status: "finalizing" });
    });
    await act(() => result.current.actions.flag(2));
    expect(mockWrites).toHaveLength(1);
  });

  it("unflags a flagged scan with a student to suggested and without a student to unmatched", async () => {
    mockRows = [
      ...defaultRows(),
      {
        id: 4,
        exam_id: 10,
        exam_index: 3,
        detected_name: null,
        detected_sis_id: null,
        matched_profile_id: null,
        match_confidence: null,
        match_status: "skipped",
        submission_id: null,
        finalized_at: null
      }
    ];
    const { result } = await renderLoaded();
    await act(() => result.current.actions.unflag(3));
    expect(mockWrites[0]).toEqual([
      ["update", { match_status: "suggested" }],
      ["eq", "id", 3],
      ["eq", "match_status", "skipped"],
      ["is", "submission_id", null],
      ["eq", "matched_profile_id", "student-3"],
      ["select", "id"]
    ]);

    await act(() => result.current.actions.unflag(4));
    expect(mockWrites[1]).toEqual([
      ["update", { match_status: "unmatched" }],
      ["eq", "id", 4],
      ["eq", "match_status", "skipped"],
      ["is", "submission_id", null],
      ["is", "matched_profile_id", null],
      ["select", "id"]
    ]);
  });

  it("refuses unflag on non-flagged rows, created rows, unknown ids and frozen batches", async () => {
    mockRows = [
      ...defaultRows(),
      {
        id: 4,
        exam_id: 10,
        exam_index: 3,
        detected_name: null,
        detected_sis_id: null,
        matched_profile_id: "student-4",
        match_confidence: 1,
        match_status: "skipped",
        submission_id: 77,
        finalized_at: null
      }
    ];
    const { result, rerender } = await renderLoaded();
    await act(() => result.current.actions.unflag(999));
    await act(() => result.current.actions.unflag(1));
    await act(() => result.current.actions.unflag(2));
    await act(() => result.current.actions.unflag(4));
    expect(mockWrites).toHaveLength(0);

    for (const status of ["finalizing", "completed", "error"]) {
      await act(async () => {
        rerender({ status });
      });
      await act(() => result.current.actions.unflag(3));
    }
    expect(mockWrites).toHaveLength(0);
  });

  it("reports unflag errors and stale conflicts, clearing any pending acknowledgment on that row", async () => {
    mockRoster = [{ private_profile_id: "student-3", profiles: { name: "Ada Lovelace" }, users: null }];
    const { result } = await renderLoaded();
    // Open a Confirm anyway prompt on flagged row #3 (detected_name is null vs roster name).
    await act(() => result.current.actions.confirm(3));
    expect(result.current.pendingAck?.id).toBe(3);

    mockWriteResult = async () => ({ data: null, error: { message: "frozen" } });
    await act(() => result.current.actions.unflag(3));
    expect(mockToaster.error).toHaveBeenCalledWith({ title: "Unflag failed", description: "frozen" });

    mockToaster.error.mockReset();
    mockWriteResult = async () => ({ data: [], error: null });
    await act(() => result.current.actions.unflag(3));
    expect(mockToaster.error).toHaveBeenCalledWith({
      title: "This exam changed before it was unflagged. Check it again."
    });
    expect(result.current.pendingAck).toBeNull();
  });
});

describe("Review Summary S7 (SCRUM-18)", () => {
  it("exposes unfiltered reviewRows without confidence and accurate summary counts", async () => {
    mockRows = [
      ...defaultRows(),
      {
        id: 4,
        exam_id: 10,
        exam_index: 3,
        detected_name: "Ada Lovelace",
        detected_sis_id: "001",
        matched_profile_id: "ada",
        match_confidence: 1,
        match_status: "confirmed",
        submission_id: 88,
        finalized_at: "2026-12-10T00:00:00Z"
      }
    ];
    const { result } = await renderLoaded();
    act(() => result.current.actions.setCategoryFilter("flagged"));
    expect(result.current.visibleRows.map((r) => r.id)).toEqual([3]);
    expect(result.current.reviewRows.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    for (const r of result.current.reviewRows) expect(r).not.toHaveProperty("match_confidence");
    expect(result.current.unfinalizedCount).toBe(1);
    expect(result.current.flaggedCount).toBe(1);
    expect(result.current.createdCount).toBe(1);
    expect(result.current.unreviewedCount).toBe(1);
  });

  it("opens and closes S7, closing non-finalize dialogs on open and clearing summaryError", async () => {
    mockRoster = [{ private_profile_id: "ada", profiles: { name: "Ada Lovelace" }, users: null }];
    mockRows = [
      {
        ...defaultRows()[0],
        detected_name: "Ada Lovelace",
        matched_profile_id: "ada",
        match_confidence: 1,
        match_status: "suggested"
      },
      defaultRows()[1]
    ];
    const { result } = await renderLoaded();
    await waitFor(() => expect(result.current.confidentCount).toBe(1));
    act(() => result.current.actions.openSpotCheck());
    expect(result.current.dialog?.kind).toBe("spotCheck");

    act(() => result.current.actions.openSummary());
    expect(result.current.summaryOpen).toBe(true);
    expect(result.current.summaryError).toBeNull();
    expect(result.current.dialog).toBeNull();

    act(() => result.current.actions.closeSummary());
    expect(result.current.summaryOpen).toBe(false);
    expect(result.current.summaryError).toBeNull();
  });

  it("allows finalizing from review and error (#1270), and disables finalizing on finalizing, completed or 0 eligible", async () => {
    const { result, rerender } = await renderLoaded("review");
    expect(result.current.canFinalize).toBe(true);

    await act(async () => {
      rerender({ status: "error" });
    });
    expect(result.current.matchesFrozen).toBe(true);
    expect(result.current.canFinalize).toBe(true);

    await act(async () => {
      rerender({ status: "finalizing" });
    });
    expect(result.current.canFinalize).toBe(false);

    await act(async () => {
      rerender({ status: "completed" });
    });
    expect(result.current.canFinalize).toBe(false);

    mockRows = mockRows.map((r) => ({ ...r, match_status: "unmatched" }));
    await act(async () => {
      rerender({ status: "review" });
    });
    await waitFor(() => expect(result.current.unfinalizedCount).toBe(0));
    expect(result.current.canFinalize).toBe(false);
  });
});

describe("Finalize Progress Dialog S8 (SCRUM-19)", () => {
  it("opens S8, blocks double-clicks and dismissal while running, and closes S8 + S7 on completed", async () => {
    let settleRpc!: (r: { data: number; error: null }) => void;
    mockRpc.mockImplementation(() => new Promise((resolve) => (settleRpc = resolve)));
    const onBatchChanged = jest.fn();
    const { result, rerender } = await renderLoaded("review", onBatchChanged);

    act(() => result.current.actions.openSummary());
    expect(result.current.summaryOpen).toBe(true);

    // Rapid double-click before React re-renders: synchronous ref ensures only one RPC call (#1262, I9).
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.actions.finalize();
      p2 = result.current.actions.finalize();
    });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("enqueue_exam_finalize", { p_batch_id: 5 });
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: true });
    expect(result.current.busy.finalize).toBe(true);

    // Cannot dismiss S8 or S7 while submitting.
    act(() => result.current.actions.closeDialog());
    act(() => result.current.actions.closeSummary());
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: true });
    expect(result.current.summaryOpen).toBe(true);

    await act(async () => {
      settleRpc({ data: 1, error: null });
      await Promise.all([p1, p2]);
    });
    expect(onBatchChanged).toHaveBeenCalledTimes(1);
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });
    expect(result.current.busy.finalize).toBe(false);
    // No premature "Submissions created" while still finalizing.
    expect(mockToaster.success).not.toHaveBeenCalled();

    // Still non-dismissible while waiting for batch to finish.
    act(() => result.current.actions.closeDialog());
    act(() => result.current.actions.closeSummary());
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });
    expect(result.current.summaryOpen).toBe(true);

    await act(async () => {
      rerender({ status: "finalizing" });
    });
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });

    await act(async () => {
      rerender({ status: "completed" });
    });
    await waitFor(() => expect(result.current.dialog).toBeNull());
    expect(result.current.summaryOpen).toBe(false);
    expect(result.current.summaryError).toBeNull();
    expect(mockToaster.success).toHaveBeenCalledWith({ title: "Submissions created" });
  });

  it("closes S8 and returns to S7 with an error when batchStatus transitions to error (I10)", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    const { result, rerender } = await renderLoaded("review");
    act(() => result.current.actions.openSummary());

    await act(() => result.current.actions.finalize());
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });
    // Stays disabled in the same status until batchStatus moves on (#1262).
    expect(result.current.canFinalize).toBe(false);

    await act(async () => {
      rerender({ status: "finalizing" });
    });
    await act(async () => {
      rerender({ status: "error" });
    });
    await waitFor(() => expect(result.current.dialog).toBeNull());
    expect(result.current.summaryOpen).toBe(true);
    expect(result.current.summaryError).toMatch(/failed/i);
    expect(mockToaster.success).not.toHaveBeenCalled();

    // Once S8 closed on error, Back to review works again.
    act(() => result.current.actions.closeSummary());
    expect(result.current.summaryOpen).toBe(false);
    expect(result.current.summaryError).toBeNull();
  });

  it("supports retrying finalize from an errored batch without prematurely re-triggering error (#1270)", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    const { result, rerender } = await renderLoaded("error");
    act(() => result.current.actions.openSummary());

    await act(() => result.current.actions.finalize());
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });
    expect(result.current.summaryError).toBeNull();

    await act(async () => {
      rerender({ status: "finalizing" });
    });
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });

    await act(async () => {
      rerender({ status: "completed" });
    });
    await waitFor(() => expect(result.current.dialog).toBeNull());
    expect(result.current.summaryOpen).toBe(false);
    expect(mockToaster.success).toHaveBeenCalledWith({ title: "Submissions created" });
  });

  it("closes S8, returns to S7 with descriptive error, toasts Finalize failed and reloads on RPC error (I10)", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "duplicate confirmed student" } });
    const onBatchChanged = jest.fn();
    const { result } = await renderLoaded("review", onBatchChanged);

    await act(() => result.current.actions.finalize());
    expect(result.current.dialog).toBeNull();
    expect(result.current.summaryOpen).toBe(true);
    expect(result.current.summaryError).toBeTruthy();
    expect(mockToaster.error).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Finalize failed", description: result.current.summaryError })
    );
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(onBatchChanged).toHaveBeenCalledTimes(1);
  });

  it("closes S8 without a success toast when enqueue_exam_finalize returns 0", async () => {
    mockRpc.mockResolvedValue({ data: 0, error: null });
    const onBatchChanged = jest.fn();
    const { result } = await renderLoaded("review", onBatchChanged);
    act(() => result.current.actions.openSummary());

    await act(() => result.current.actions.finalize());
    expect(result.current.dialog).toBeNull();
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(onBatchChanged).toHaveBeenCalledTimes(1);
  });

  it("stays coherent on S3 when initially loaded in finalizing state (#1262)", async () => {
    const { result } = await renderLoaded("finalizing");
    expect(result.current.summaryOpen).toBe(false);
    expect(result.current.dialog).toBeNull();
    expect(result.current.matchesFrozen).toBe(true);
    expect(result.current.canFinalize).toBe(false);
  });
});

describe("Ticket 17 (SCRUM-21): action safety", () => {
  it("refuses the unavailable row actions even when invoked directly", async () => {
    mockRows.push({ ...defaultRows()[1], id: 4, submission_id: 99 });
    const { result, rerender } = await renderLoaded();
    await act(async () => {
      await result.current.actions.confirm(1);
      await result.current.actions.assignStudent(4, "new-student");
      await result.current.actions.confirm(4);
      await result.current.actions.flag(4);
    });
    expect(mockWrites).toHaveLength(0);
    for (const status of ["finalizing", "completed", "error"]) {
      await act(async () => rerender({ status }));
      await act(async () => {
        await result.current.actions.assignStudent(1, "new-student");
        await result.current.actions.confirm(2);
        await result.current.actions.flag(1);
        await result.current.actions.unflag(3);
      });
    }
    expect(mockWrites).toHaveLength(0);
  });

  it.each([
    ["assign", 1, "Update failed"],
    ["confirm", 2, "Confirm failed"],
    ["flag", 1, "Skip failed"],
    ["unflag", 3, "Unflag failed"]
  ] as const)("locks %s per row and clears the busy state after a rejected request", async (action, id, title) => {
    mockRoster = [
      { private_profile_id: "student-2", profiles: { name: "Ada Lovelace" }, users: null },
      { private_profile_id: "student-9", profiles: { name: "Grace Hopper" }, users: null }
    ];
    mockRows[1].detected_name = "Ada Lovelace";
    const { result } = await renderLoaded();
    let reject!: (error: Error) => void;
    mockWriteResult = () => new Promise((_, fail) => (reject = fail));
    // Assign a student no other exam holds: student-2 is confirmed on exam 2, so picking it for exam 1
    // would open the duplicate warning (F7) and write nothing.
    const invoke = () =>
      action === "assign" ? result.current.actions.assignStudent(id, "student-9") : result.current.actions[action](id);
    let pending!: Promise<void>;
    act(() => {
      pending = invoke();
      void invoke();
      void result.current.actions.flag(id);
      void result.current.actions.finalize();
    });
    expect(result.current.busy.rows[id]).toBe(action);
    expect(result.current.canFinalize).toBe(false);
    expect(mockRpc).not.toHaveBeenCalled();
    await waitFor(() => expect(mockWrites).toHaveLength(1));
    await act(async () => {
      reject(new Error("Network connection lost"));
      await pending;
    });
    expect(result.current.busy.rows[id]).toBeUndefined();
    expect(mockToaster.error).toHaveBeenCalledWith({ title, description: "Network connection lost" });
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(result.current.canFinalize).toBe(true);
  });

  it("does not confirm a spot-check that was opened before a batch froze", async () => {
    mockRoster = [{ private_profile_id: "ada", profiles: { name: "Ada Lovelace" }, users: null }];
    mockRows = [
      {
        ...defaultRows()[0],
        detected_name: "Ada Lovelace",
        matched_profile_id: "ada",
        match_confidence: 1,
        match_status: "suggested"
      }
    ];
    const { result, rerender } = await renderLoaded();
    await waitFor(() => expect(result.current.confidentCount).toBe(1));
    act(() => result.current.actions.openSpotCheck());
    expect(result.current.dialog?.kind).toBe("spotCheck");
    const staleConfirm = result.current.actions.confirmAllConfident;
    await act(async () => rerender({ status: "finalizing" }));
    await act(async () => staleConfirm());
    expect(mockWrites).toHaveLength(0);
  });

  it("does not report a successful enqueue as failed when the later batch refresh rejects", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    const onBatchChanged = jest.fn(async () => {
      throw new Error("Batch refresh failed");
    });
    const { result } = await renderLoaded("review", onBatchChanged);
    await act(() => result.current.actions.finalize());
    expect(result.current.dialog).toEqual({ kind: "finalize", submitting: false });
    expect(result.current.canFinalize).toBe(false);
    expect(result.current.summaryError).toBeNull();
    expect(mockToaster.error).toHaveBeenCalledWith({ title: "Refresh failed", description: "Batch refresh failed" });
    expect(mockToaster.error).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Finalize failed" }));
    await act(() => result.current.actions.finalize());
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it("deduplicates Refresh and reports a rejected batch reload", async () => {
    let reject!: (error: Error) => void;
    const onBatchChanged = jest.fn(() => new Promise<void>((_, fail) => (reject = fail)));
    const { result } = await renderLoaded("review", onBatchChanged);
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.actions.refresh();
      void result.current.actions.refresh();
    });
    expect(result.current.busy.refresh).toBe(true);
    expect(onBatchChanged).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error("Batch refresh failed"));
      await pending;
    });
    expect(result.current.busy.refresh).toBe(false);
    expect(mockToaster.error).toHaveBeenCalledWith({ title: "Refresh failed", description: "Batch refresh failed" });
  });
});

describe("the view never talks to Supabase (C3)", () => {
  it("MatchReview gets its data and writes through useScanReview, not the Supabase client", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview.tsx"),
      "utf8"
    );
    expect(source).not.toMatch(/@\/utils\/supabase/);
    expect(source).toMatch(/useScanReview/);
  });
});
