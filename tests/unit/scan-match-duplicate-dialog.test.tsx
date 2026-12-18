/**
 * Scan & Match redesign, SCRUM-16: the Duplicate Student Warning dialog (S6). Renders MatchReview
 * with Supabase mocked, covering F7 (warning opens on pick and on Confirm before any write),
 * F8 (Yes clears the other scan then updates this one, plus partial failure recovery), and
 * F9 (No leaves both scans unchanged).
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

type Row = {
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

let mockRows: Row[] = [];
const mockRoster = [
  { private_profile_id: "alice", profiles: { name: "Alice Smith", sortable_name: "Smith, Alice" }, users: null },
  { private_profile_id: "bob", profiles: { name: "Bob Jones", sortable_name: "Jones, Bob" }, users: null }
];

const mockWrites: unknown[][][] = [];
let mockWriteResults: Array<{ data: unknown; error: { message: string } | null }> = [];

function mockChain(table: string) {
  const ops: unknown[][] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "order", "update", "limit", "maybeSingle"])
    chain[method] = (...args: unknown[]) => {
      ops.push([method, ...args]);
      return chain;
    };
  chain.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => {
    if (ops.some(([m]) => m === "update")) {
      mockWrites.push(ops);
      const next = mockWriteResults.shift() ?? { data: [{ id: 1 }], error: null };
      return Promise.resolve(next).then(resolve, reject);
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

const mockToaster = toaster as unknown as { success: jest.Mock; error: jest.Mock };

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

function row(id: number, exam_index: number, overrides: Partial<Row> = {}): Row {
  return {
    id,
    exam_id: 10,
    exam_index,
    detected_name: "Alice Smith",
    detected_sis_id: null,
    matched_profile_id: "alice",
    match_confidence: 1,
    match_status: "suggested",
    submission_id: null,
    finalized_at: null,
    ...overrides
  };
}

beforeEach(() => {
  mockWrites.length = 0;
  mockWriteResults = [];
  jest.clearAllMocks();
  mockRows = [
    row(1, 0, { detected_name: "Alice Smith", matched_profile_id: "alice", match_status: "confirmed" }),
    row(2, 1, {
      detected_name: "Nobody Here",
      matched_profile_id: null,
      match_confidence: 0,
      match_status: "unmatched"
    })
  ];
});

async function renderReview() {
  render(
    <ChakraProvider value={defaultSystem}>
      <MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />
    </ChakraProvider>
  );
  await waitFor(() => expect(screen.getByLabelText("Student for exam #2")).not.toBeDisabled());
}

async function pickAliceOnExam2() {
  fireEvent.click(screen.getByLabelText("Student for exam #2"));
  const search = await screen.findByLabelText("Search students");
  fireEvent.change(search, { target: { value: "alice" } });
  fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
}

describe("Duplicate student warning dialog (F7, F8, F9, I6, I10)", () => {
  it("opens before writing when picking a student already confirmed on another scan, and No writes nothing (F7, F9)", async () => {
    await renderReview();
    await pickAliceOnExam2();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Student already matched");
    expect(dialog).toHaveTextContent(/Alice Smith is already confirmed on exam #1/);
    expect(mockWrites).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "No" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockWrites).toHaveLength(0);
  });

  it("moves the student when Yes is clicked: clears the earlier exam first, then assigns this one (F8)", async () => {
    mockWriteResults = [
      { data: [{ id: 1 }], error: null },
      { data: [{ id: 2 }], error: null }
    ];
    await renderReview();
    await pickAliceOnExam2();

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, move student" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockWrites).toHaveLength(2);
    // First update clears exam #1; second assigns Alice to exam #2.
    expect(mockWrites[0]).toContainEqual(["eq", "id", 1]);
    expect(mockWrites[0]).toContainEqual(["update", expect.objectContaining({ matched_profile_id: null })]);
    expect(mockWrites[1]).toContainEqual(["eq", "id", 2]);
    expect(mockWrites[1]).toContainEqual(["update", expect.objectContaining({ matched_profile_id: "alice" })]);
  });

  it("opens when confirming a suggested scan whose student is already confirmed elsewhere, then confirms on Yes (F7, F8)", async () => {
    mockRows = [
      row(1, 0, { detected_name: "Alice Smith", matched_profile_id: "alice", match_status: "confirmed" }),
      row(2, 1, { detected_name: "Alice Smith", matched_profile_id: "alice", match_status: "suggested" })
    ];
    mockWriteResults = [
      { data: [{ id: 1 }], error: null },
      { data: [{ id: 2 }], error: null }
    ];
    await renderReview();

    const rows = screen.getAllByRole("row");
    fireEvent.click(within(rows[2]).getByRole("button", { name: "Confirm" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(/Alice Smith is already confirmed on exam #1/);
    expect(mockWrites).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, move student" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockWrites).toHaveLength(2);
    expect(mockWrites[1]).toContainEqual(["update", expect.objectContaining({ match_status: "confirmed" })]);
  });

  it("keeps the dialog open with an error if clearing the earlier exam fails (I10)", async () => {
    mockWriteResults = [{ data: null, error: { message: "permission denied" } }];
    await renderReview();
    await pickAliceOnExam2();

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, move student" }));

    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(/permission denied/));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("closes and reports a recovery error toast when the second update fails after clearing the first (F8, I10)", async () => {
    mockWriteResults = [
      { data: [{ id: 1 }], error: null },
      { data: null, error: { message: "row locked" } }
    ];
    await renderReview();
    await pickAliceOnExam2();

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, move student" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mockToaster.error).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "The student is now on neither exam",
        description: expect.stringMatching(/row locked/)
      })
    );
  });
});
