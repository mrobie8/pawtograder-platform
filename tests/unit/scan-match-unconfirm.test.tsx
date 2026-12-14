/**
 * Scan & Match redesign: the Unconfirm action on Validated scans, through MatchReview, useScanReview,
 * scanReviewData and ScanRow. A Validated row shows Unconfirm in place of Confirm; unconfirming keeps
 * the student as a suggestion, clears the stored confidence, and returns the row to Needs Attention
 * (never Confident), so it is out of bulk confirmation and submission creation.
 *
 * The Supabase mock and helpers below are the same as scan-match-flag-unflag.test.tsx.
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
    })
  ];
});

describe("Unconfirming a Validated scan", () => {
  it("shows Unconfirm instead of Confirm on Validated rows only", async () => {
    await renderReview();
    expect(within(examRow(1)).getByText("Validated")).toBeInTheDocument();
    expect(within(examRow(1)).getByRole("button", { name: "Unconfirm" })).toBeEnabled();
    expect(within(examRow(1)).queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(within(examRow(2)).getByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(within(examRow(2)).queryByRole("button", { name: "Unconfirm" })).toBeNull();
  });

  it("moves the scan to Needs Attention, keeps its student, and drops it from submission creation", async () => {
    await renderReview();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2 reviewed");
    expect(screen.getByRole("button", { name: "Create 1 submission(s)" })).toBeEnabled();

    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unconfirm" })));
    // Needs Attention, not Confident, even though the worker's confidence was "SIS id and name agree".
    await waitFor(() => expect(within(examRow(1)).getByText("Needs Attention")).toBeInTheDocument());
    expect(within(examRow(1)).getByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("0 of 2 reviewed");
    expect(screen.getByRole("button", { name: "Create 0 submission(s)" })).toBeDisabled();
    expect(mockRows[0]).toMatchObject({
      match_status: "suggested",
      match_confidence: null,
      matched_profile_id: "alice"
    });
    expect(eligibleForSubmission(mockRows)).toEqual([]);
    expect(mockWrites[0]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "suggested", match_confidence: null }],
        ["eq", "id", 1],
        ["eq", "match_status", "confirmed"],
        ["is", "submission_id", null],
        ["is", "finalized_at", null],
        ["eq", "matched_profile_id", "alice"]
      ])
    );
  });

  it("can be confirmed again after unconfirming", async () => {
    await renderReview();
    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unconfirm" })));
    await waitFor(() => expect(within(examRow(1)).getByText("Needs Attention")).toBeInTheDocument());

    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Confirm" })));
    await waitFor(() => expect(within(examRow(1)).getByText("Validated")).toBeInTheDocument());
    expect(mockRows[0].match_status).toBe("confirmed");
  });

  it("reports a conflict and reloads when another change beats Unconfirm", async () => {
    mockWriteHandler = async () => ({ data: [], error: null });
    await renderReview();
    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unconfirm" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({
        title: "This exam changed before it was unconfirmed. Check it again."
      })
    );
    expect(within(examRow(1)).getByText("Validated")).toBeInTheDocument();
  });

  it("reports a database error", async () => {
    mockWriteHandler = async () => ({ data: null, error: { message: "permission denied" } });
    await renderReview();
    await act(async () => fireEvent.click(within(examRow(1)).getByRole("button", { name: "Unconfirm" })));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith({ title: "Unconfirm failed", description: "permission denied" })
    );
  });

  it("is disabled once the batch is finalizing", async () => {
    await renderReview("finalizing");
    expect(within(examRow(1)).getByRole("button", { name: "Unconfirm" })).toBeDisabled();
  });
});
