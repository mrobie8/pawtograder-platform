/**
 * Scan & Match redesign, SCRUM-15: Flag and Unflag actions through MatchReview, useScanReview,
 * scanReviewData and ScanRow.
 *
 * Covers F10 (flagging moves a scan to Flagged/skipped, updates the progress counter and excludes
 * it from submission creation; unflagging returns it to suggested or unmatched), guarded-write
 * conflict/error handling, and the Created/frozen batch locks.
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

type MockScanRow = {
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
type WriteResp = { data: { id: number }[] | null; error: { message: string } | null };

let mockRows: MockScanRow[] = [];
const mockWrites: Op[][] = [];
let mockWriteHandler: (ops: Op[]) => Promise<WriteResp>;

const mockRoster = [
  { private_profile_id: "alice", profiles: { name: "Alice Smith", sortable_name: "Smith, Alice" }, users: null },
  { private_profile_id: "bob", profiles: { name: "Bob Jones", sortable_name: "Jones, Bob" }, users: null },
  { private_profile_id: "carol", profiles: { name: "Carol King", sortable_name: "King, Carol" }, users: null }
];

function makeRow(id: number, overrides: Partial<MockScanRow> = {}): MockScanRow {
  return {
    id,
    exam_id: 10,
    exam_index: id - 1,
    detected_name: null,
    detected_sis_id: null,
    matched_profile_id: null,
    match_confidence: null,
    match_status: "unmatched",
    submission_id: null,
    finalized_at: null,
    ...overrides
  };
}

/** Applies a simple guarded update against mockRows so reload reflects the written state. */
function applyMockUpdate(ops: Op[]): WriteResp {
  const updateOp = ops.find(([m]) => m === "update");
  const idOp = ops.find(([m, col]) => m === "eq" && col === "id");
  if (!updateOp || !idOp) return { data: [], error: null };
  const payload = updateOp[1] as Partial<MockScanRow>;
  const target = mockRows.find((r) => r.id === idOp[2]);
  if (!target) return { data: [], error: null };

  // Enforce the exact guarded conditions the data layer sends.
  for (const [method, col, val] of ops) {
    const key = col as keyof MockScanRow;
    if (method === "eq" && target[key] !== val) return { data: [], error: null };
    if (method === "is" && target[key] !== val) return { data: [], error: null };
    if (method === "in" && !(val as unknown[]).includes(target[key])) return { data: [], error: null };
  }
  Object.assign(target, payload);
  return { data: [{ id: target.id }], error: null };
}

function mockChain(table: string) {
  const ops: Op[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "order", "update", "limit", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      ops.push([method, ...args]);
      return chain;
    };
  }
  chain.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => {
    if (ops.some(([m]) => m === "update")) {
      mockWrites.push(ops);
      return mockWriteHandler(ops).then(resolve, reject);
    }
    const data = table === "user_roles" ? mockRoster : mockRows.map((r) => ({ ...r }));
    return Promise.resolve({ data, error: null }).then(resolve, reject);
  };
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: jest.fn() })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));

import MatchReview from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview";
import { toaster } from "@/components/ui/toaster";
import { eligibleForSubmission } from "@/lib/exam/scanReview";

const mockToaster = toaster as unknown as { success: jest.Mock; error: jest.Mock };

function examRow(n: number): HTMLElement {
  return screen.getByRole("cell", { name: `#${n}` }).closest("tr") as HTMLElement;
}

async function renderReview(batchStatus = "review") {
  render(
    <ChakraProvider value={defaultSystem}>
      <MatchReview batchId={5} classId={7} batchStatus={batchStatus} onBatchChanged={jest.fn()} />
    </ChakraProvider>
  );
  await screen.findByRole("cell", { name: "#1" });
  // Wait for roster-dependent categorization when a suggested row with confidence 1 is present.
  if (mockRows.some((r) => r.match_status === "suggested" && r.match_confidence === 1 && r.matched_profile_id)) {
    await waitFor(() => expect(screen.queryByText("Student not on the roster")).toBeNull());
  }
}

beforeEach(() => {
  mockWrites.length = 0;
  mockWriteHandler = async (ops) => applyMockUpdate(ops);
  jest.clearAllMocks();
  mockRows = [
    makeRow(1, {
      detected_name: "Alice Smith",
      matched_profile_id: "alice",
      match_confidence: 1,
      match_status: "confirmed"
    }),
    makeRow(2, {
      detected_name: "Bob Jones",
      matched_profile_id: "bob",
      match_confidence: 1,
      match_status: "suggested"
    }),
    makeRow(3, {
      detected_name: "Smudge",
      matched_profile_id: null,
      match_confidence: 0,
      match_status: "unmatched"
    })
  ];
});

describe("Flagging a scan (SCRUM-15, F10, I3, I7)", () => {
  it("moves a scan to Flagged (skipped), updates the progress counter, and excludes it from submission creation", async () => {
    await renderReview();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3 reviewed");
    expect(screen.getByRole("button", { name: "Create 1 submission(s)" })).toBeEnabled();

    // Flag the suggested scan (#2): becomes Flagged, reviewed counter increments, button switches to Unflag.
    await act(async () => fireEvent.click(within(examRow(2)).getByRole("button", { name: "Flag" })));
    await waitFor(() => expect(within(examRow(2)).getByText("Flagged")).toBeInTheDocument());
    expect(within(examRow(2)).getByRole("button", { name: "Unflag" })).toBeEnabled();
    expect(within(examRow(2)).queryByRole("button", { name: "Flag" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3 reviewed");
    expect(mockRows[1].match_status).toBe("skipped");
    expect(eligibleForSubmission(mockRows).map((r) => r.id)).toEqual([1]);

    // Flagging a previously confirmed scan (#1) removes it from eligibleForSubmission and Create count.
    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Flag" })));
    await waitFor(() => expect(within(examRow(1)).getByText("Flagged")).toBeInTheDocument());
    expect(eligibleForSubmission(mockRows)).toEqual([]);
    expect(screen.getByRole("button", { name: "Create 0 submission(s)" })).toBeDisabled();
    expect(mockWrites[1]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "skipped" }],
        ["eq", "id", 1],
        ["eq", "match_status", "confirmed"],
        ["eq", "matched_profile_id", "alice"]
      ])
    );
  });
});

describe("Unflagging a scan (SCRUM-15, F10)", () => {
  it("returns a flagged scan with a student to suggested and updates the progress counter", async () => {
    mockRows = [
      makeRow(1, {
        detected_name: "Alice Smith",
        matched_profile_id: "alice",
        match_confidence: 1,
        match_status: "skipped"
      })
    ];
    await renderReview();
    expect(within(examRow(1)).getByText("Flagged")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 1 reviewed");

    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unflag" })));
    await waitFor(() => expect(within(examRow(1)).getByText("Confident")).toBeInTheDocument());
    expect(within(examRow(1)).getByRole("button", { name: "Flag" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("0 of 1 reviewed");
    expect(mockRows[0].match_status).toBe("suggested");
    expect(mockWrites[0]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "suggested" }],
        ["eq", "id", 1],
        ["eq", "match_status", "skipped"],
        ["is", "submission_id", null],
        ["eq", "matched_profile_id", "alice"]
      ])
    );
  });

  it("returns a flagged scan without a student to unmatched (Needs Attention)", async () => {
    mockRows = [
      makeRow(1, {
        detected_name: "Smudge",
        matched_profile_id: null,
        match_confidence: 0,
        match_status: "skipped"
      })
    ];
    await renderReview();
    expect(within(examRow(1)).getByText("Flagged")).toBeInTheDocument();

    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unflag" })));
    await waitFor(() => expect(within(examRow(1)).getByText("Needs Attention")).toBeInTheDocument());
    expect(within(examRow(1)).getByRole("button", { name: "Flag" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("0 of 1 reviewed");
    expect(mockRows[0].match_status).toBe("unmatched");
    expect(mockWrites[0]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "unmatched" }],
        ["eq", "id", 1],
        ["eq", "match_status", "skipped"],
        ["is", "submission_id", null],
        ["is", "matched_profile_id", null]
      ])
    );
  });
});

describe("Guarded-write conflicts and errors on Flag/Unflag", () => {
  it("reports a conflict and reloads when another change beats Flag", async () => {
    mockWriteHandler = async () => {
      // Simulate another grader having confirmed the row before this Flag landed.
      mockRows[1].match_status = "confirmed";
      return { data: [], error: null };
    };
    await renderReview();
    await act(async () => fireEvent.click(within(examRow(2)).getByRole("button", { name: "Flag" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({
        title: "This exam changed before it was skipped. Check it again."
      })
    );
    // Reload brings the row's real status onto screen.
    await waitFor(() => expect(within(examRow(2)).getByText("Validated")).toBeInTheDocument());
  });

  it("reports a conflict and reloads when another change beats Unflag", async () => {
    mockRows = [
      makeRow(1, {
        detected_name: "Alice Smith",
        matched_profile_id: "alice",
        match_confidence: 1,
        match_status: "skipped"
      })
    ];
    mockWriteHandler = async () => {
      mockRows[0].match_status = "confirmed";
      return { data: [], error: null };
    };
    await renderReview();
    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unflag" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({
        title: "This exam changed before it was unflagged. Check it again."
      })
    );
    await waitFor(() => expect(within(examRow(1)).getByText("Validated")).toBeInTheDocument());
  });

  it("reports database errors on Flag and Unflag", async () => {
    mockRows = [
      makeRow(1, { detected_name: "Alice Smith", matched_profile_id: "alice", match_status: "suggested" }),
      makeRow(2, { detected_name: "Bob Jones", matched_profile_id: "bob", match_status: "skipped" })
    ];
    mockWriteHandler = async () => ({ data: null, error: { message: "frozen by trigger" } });
    await renderReview();

    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Flag" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({ title: "Skip failed", description: "frozen by trigger" })
    );

    await act(async () => fireEvent.click(within(examRow(2)).getByRole("button", { name: "Unflag" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({ title: "Unflag failed", description: "frozen by trigger" })
    );
  });
});

describe("Locked scans and frozen batches (C4, I4)", () => {
  it("disables Flag on Created rows (submission_id set) and never sends writes", async () => {
    mockRows = [
      makeRow(1, {
        detected_name: "Carol King",
        matched_profile_id: "carol",
        match_confidence: 1,
        match_status: "confirmed",
        submission_id: 99,
        finalized_at: "2026-12-01T00:00:00Z"
      })
    ];
    await renderReview("review");
    const flagBtn = within(examRow(1)).getByRole("button", { name: "Flag" });
    expect(flagBtn).toBeDisabled();
    fireEvent.click(flagBtn);
    expect(mockWrites).toHaveLength(0);
  });

  it.each(["finalizing", "completed", "error"])(
    "disables Flag and Unflag when batchStatus is %s and sends no writes",
    async (status) => {
      mockRows = [
        makeRow(1, { detected_name: "Alice Smith", matched_profile_id: "alice", match_status: "suggested" }),
        makeRow(2, { detected_name: "Bob Jones", matched_profile_id: "bob", match_status: "skipped" })
      ];
      await renderReview(status);
      const flagBtn = within(examRow(1)).getByRole("button", { name: "Flag" });
      const unflagBtn = within(examRow(2)).getByRole("button", { name: "Unflag" });
      expect(flagBtn).toBeDisabled();
      expect(unflagBtn).toBeDisabled();
      fireEvent.click(flagBtn);
      fireEvent.click(unflagBtn);
      expect(mockWrites).toHaveLength(0);
    }
  );
});
