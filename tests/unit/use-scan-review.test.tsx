/**
 * Scan & Match redesign: the useScanReview controller hook. Confirm, pick, Skip and Create are covered
 * through MatchReview by the issue-1262, issue-1265 and issue-1270 tests; this file covers selection,
 * the actions other tickets will build, and that the view itself never talks to Supabase.
 */
import { readFileSync } from "fs";
import path from "path";
import { act, renderHook, waitFor } from "@testing-library/react";

// One scan in each of three categories: #1 Needs Attention, #2 Validated, #3 Flagged.
const mockStatuses = ["unmatched", "confirmed", "skipped"];
const mockRows = [1, 2, 3].map((id) => ({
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

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "order", "update", "limit", "maybeSingle"])
    chain[method] = () => chain;
  // A fresh copy per request, as Supabase returns: the hook must see a change to mockRows on reload.
  chain.then = (resolve: (r: unknown) => unknown) =>
    resolve({ data: table === "user_roles" ? [] : mockRows.map((row) => ({ ...row })), error: null });
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: jest.fn() })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));

import { useScanReview } from "@/hooks/useScanReview";

async function renderLoaded() {
  const hook = renderHook(() =>
    useScanReview({ batchId: 5, classId: 7, batchStatus: "review", onBatchChanged: jest.fn() })
  );
  await waitFor(() => expect(hook.result.current.scans).toHaveLength(3));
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
      act(() => result.current.actions.refresh());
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

describe("actions built in other tickets", () => {
  it("fail loudly instead of doing nothing until they are built", async () => {
    const { result } = await renderLoaded();
    await expect(result.current.actions.unflag(1)).rejects.toThrow("SCRUM-15");
    expect(() => result.current.actions.openSummary()).toThrow("SCRUM-18");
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
