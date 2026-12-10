/**
 * Scan & Match redesign: the useScanReview controller hook. Confirm, pick, Skip and Create are covered
 * through MatchReview by the issue-1262, issue-1265 and issue-1270 tests; this file covers selection,
 * the actions other tickets will build, and that the view itself never talks to Supabase.
 */
import { readFileSync } from "fs";
import path from "path";
import { act, renderHook, waitFor } from "@testing-library/react";

const mockRows = [1, 2, 3].map((id) => ({
  id,
  exam_id: 10,
  exam_index: id - 1,
  detected_name: null,
  detected_sis_id: null,
  matched_profile_id: null,
  match_confidence: null,
  match_status: "unmatched",
  submission_id: null,
  finalized_at: null
}));

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "order", "update", "limit", "maybeSingle"])
    chain[method] = () => chain;
  chain.then = (resolve: (r: unknown) => unknown) =>
    resolve({ data: table === "user_roles" ? [] : mockRows, error: null });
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

describe("actions built in other tickets", () => {
  it("fail loudly instead of doing nothing until they are built", async () => {
    const { result } = await renderLoaded();
    await expect(result.current.actions.unflag(1)).rejects.toThrow("SCRUM-15");
    await expect(result.current.actions.confirmAllConfident()).rejects.toThrow("SCRUM-17");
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
