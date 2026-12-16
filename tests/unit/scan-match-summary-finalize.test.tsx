/**
 * Scan & Match redesign, SCRUM-18 (Review Summary S7) & SCRUM-19 (Finalize Progress Dialog S8).
 *
 * Covers F13 (S7 lists all unfiltered scans with matched student, Flagged, Already created, or
 * Not yet reviewed, accurate counts, zero confidence, Back/Esc returns without RPC), F14/I9
 * (S8 opens on Finalize, shows progress, blocks double-click duplicate RPCs), and D6/F15/I10
 * (completed closes S8 and returns to S3 with "Submissions created"; RPC failure or batch error
 * closes S8 and returns to S7 with a descriptive role="alert" error and never shows success).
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

type BatchRow = { id: number; status: string; total_pages: number; pages_per_exam: number; error: string | null };

let mockRows: MockScanRow[] = [];
let mockBatches: BatchRow[] = [];
const mockRpc = jest.fn();

const mockRoster = [
  { private_profile_id: "alice", profiles: { name: "Alice Smith", sortable_name: "Smith, Alice" }, users: null },
  { private_profile_id: "bob", profiles: { name: "Bob Jones", sortable_name: "Jones, Bob" }, users: null },
  { private_profile_id: "carol", profiles: { name: "Carol King", sortable_name: "King, Carol" }, users: null },
  { private_profile_id: "dan", profiles: { name: "Dan Wu", sortable_name: "Wu, Dan" }, users: null }
];

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "not", "order", "update", "limit", "maybeSingle"]) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => {
    let data: unknown;
    if (table === "user_roles") data = mockRoster;
    else if (table === "exams") data = { id: 10, num_pages: 1 };
    else if (table === "exam_scan_batches") data = mockBatches.map((b) => ({ ...b }));
    else data = mockRows.map((r) => ({ ...r }));
    return Promise.resolve({ data, error: null }).then(resolve, reject);
  };
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: (...args: unknown[]) => mockRpc(...args) })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useParams: () => ({ course_id: "7", assignment_id: "9" }) }));
jest.mock("@/lib/exam/examClient", () => ({ uploadExamScanBatch: jest.fn() }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));
jest.mock("@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/ExamFeatureGate", () => ({
  ExamFeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));

import MatchReview from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview";
import ExamScansPage from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/scans/page";
import { ReviewSummary } from "@/components/exam/ReviewSummary";
import { toaster } from "@/components/ui/toaster";
import { buildCategorizeContext, toReviewView } from "@/lib/exam/scanReview";

const mockToaster = toaster as unknown as { success: jest.Mock; error: jest.Mock };
const wrap = (ui: React.ReactElement) => <ChakraProvider value={defaultSystem}>{ui}</ChakraProvider>;

function fullBatchRows(): MockScanRow[] {
  return [
    {
      id: 1,
      exam_id: 10,
      exam_index: 0,
      detected_name: "Alice Smith",
      detected_sis_id: "1001",
      matched_profile_id: "alice",
      match_confidence: 1,
      match_status: "confirmed",
      submission_id: null,
      finalized_at: null
    },
    {
      id: 2,
      exam_id: 10,
      exam_index: 1,
      detected_name: "Bob Jones",
      detected_sis_id: "1002",
      matched_profile_id: "bob",
      match_confidence: 0.9,
      match_status: "confirmed",
      submission_id: null,
      finalized_at: null
    },
    {
      id: 3,
      exam_id: 10,
      exam_index: 2,
      detected_name: "Smudge",
      detected_sis_id: null,
      matched_profile_id: null,
      match_confidence: 0,
      match_status: "skipped",
      submission_id: null,
      finalized_at: null
    },
    {
      id: 4,
      exam_id: 10,
      exam_index: 3,
      detected_name: "Carol King",
      detected_sis_id: "1003",
      matched_profile_id: "carol",
      match_confidence: 1,
      match_status: "confirmed",
      submission_id: 77,
      finalized_at: "2026-12-01T00:00:00Z"
    },
    {
      id: 5,
      exam_id: 10,
      exam_index: 4,
      detected_name: "Dan W",
      detected_sis_id: null,
      matched_profile_id: "dan",
      match_confidence: 0.6,
      match_status: "suggested",
      submission_id: null,
      finalized_at: null
    }
  ];
}

function summaryRow(summary: HTMLElement, n: number): HTMLElement {
  return within(summary)
    .getByRole("cell", { name: `#${n}` })
    .closest("tr") as HTMLElement;
}

beforeEach(() => {
  mockRows = fullBatchRows();
  mockBatches = [{ id: 5, status: "review", total_pages: 5, pages_per_exam: 1, error: null }];
  mockRpc.mockReset();
  mockRpc.mockResolvedValue({ data: 2, error: null });
  jest.clearAllMocks();
});

describe("Review Summary S7 (SCRUM-18, F13, D4)", () => {
  it("opens in place of the table, lists every scan even when a category filter was active, shows counts, and renders no confidence", async () => {
    render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
    await screen.findByRole("button", { name: "Create 2 submission(s)" });
    // Wait for roster so student names are resolved.
    await waitFor(() => expect(screen.queryByText("Student not on the roster")).toBeNull());

    // Activate a narrow filter in S3 so only Flagged (#3) is shown in the table.
    const filters = screen.getByRole("group", { name: "Show exams by category" });
    fireEvent.click(within(filters).getByRole("button", { name: "Flagged (1)" }));
    expect(screen.queryByRole("cell", { name: "#1" })).toBeNull();
    expect(screen.getByRole("cell", { name: "#3" })).toBeInTheDocument();

    // Open Review Summary (S7): replaces category filter, Confirm all, and ScanTable.
    fireEvent.click(screen.getByRole("button", { name: "Create 2 submission(s)" }));
    const summary = await screen.findByRole("region", { name: "Review summary" });
    expect(screen.queryByRole("group", { name: "Show exams by category" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Confirm all/ })).toBeNull();

    // Counts reflect the whole batch.
    const counts = within(summary).getByRole("group", { name: "Review summary counts" });
    expect(counts).toHaveTextContent("To be created: 2");
    expect(counts).toHaveTextContent("Flagged: 1");
    expect(counts).toHaveTextContent("Not yet reviewed: 1");
    expect(counts).toHaveTextContent("Already created: 1");

    // All 5 rows are listed unfiltered with their student and summary status.
    expect(within(summary).getAllByRole("row")).toHaveLength(6); // header + 5 scans
    expect(summaryRow(summary, 1)).toHaveTextContent("Alice Smith");
    expect(summaryRow(summary, 1)).toHaveTextContent("To be created");
    expect(summaryRow(summary, 2)).toHaveTextContent("Bob Jones");
    expect(summaryRow(summary, 2)).toHaveTextContent("To be created");
    expect(summaryRow(summary, 3)).toHaveTextContent("Smudge");
    expect(summaryRow(summary, 3)).toHaveTextContent("Flagged");
    expect(summaryRow(summary, 4)).toHaveTextContent("Carol King");
    expect(summaryRow(summary, 4)).toHaveTextContent("Already created");
    expect(summaryRow(summary, 5)).toHaveTextContent("Dan Wu");
    expect(summaryRow(summary, 5)).toHaveTextContent("Not yet reviewed");

    // Zero confidence information rendered anywhere in S7 (D4 as changed in SCRUM-5).
    expect(summary).not.toHaveTextContent(/%/);
    expect(summary).not.toHaveTextContent(/confidence/i);
    expect(summary).not.toHaveTextContent(/SIS matched/i);
    expect(summary).not.toHaveTextContent(/\b(0\.\d|100)\b/);
  });

  it("returns to S3 on Back to review and Escape without calling enqueue_exam_finalize", async () => {
    render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
    const createBtn = await screen.findByRole("button", { name: "Create 2 submission(s)" });
    fireEvent.click(createBtn);
    const summary = await screen.findByRole("region", { name: "Review summary" });

    // Back to review button returns to S3.
    fireEvent.click(within(summary).getByRole("button", { name: "Back to review" }));
    expect(screen.queryByRole("region", { name: "Review summary" })).toBeNull();
    expect(screen.getByRole("group", { name: "Show exams by category" })).toBeInTheDocument();

    // Open again and press Escape: returns to S3.
    fireEvent.click(screen.getByRole("button", { name: "Create 2 submission(s)" }));
    await screen.findByRole("region", { name: "Review summary" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Review summary" })).toBeNull();
    expect(screen.getByRole("group", { name: "Show exams by category" })).toBeInTheDocument();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("disables Finalize when 0 eligible or cannot finalize, and keeps it enabled for errored-batch recovery (#1270)", () => {
    const ctx = buildCategorizeContext(
      mockRoster.map((r) => ({ profile_id: r.private_profile_id, name: r.profiles.name }))
    );
    const rows = fullBatchRows().map((r) => toReviewView(r, ctx));
    const onFinalize = jest.fn();
    const onBack = jest.fn();

    const { rerender } = render(
      wrap(
        <ReviewSummary
          rows={rows}
          ctx={ctx}
          unfinalizedCount={0}
          flaggedCount={1}
          unreviewedCount={1}
          createdCount={1}
          canFinalize={false}
          matchesFrozen={false}
          busy={false}
          error={null}
          onFinalize={onFinalize}
          onBack={onBack}
        />
      )
    );
    expect(screen.getByRole("button", { name: "Finalize 0 submission(s)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back to review" })).toBeEnabled();

    // Frozen completed/finalizing batch: canFinalize=false disables Finalize.
    rerender(
      wrap(
        <ReviewSummary
          rows={rows}
          ctx={ctx}
          unfinalizedCount={2}
          flaggedCount={1}
          unreviewedCount={1}
          createdCount={1}
          canFinalize={false}
          matchesFrozen={true}
          busy={false}
          error={null}
          onFinalize={onFinalize}
          onBack={onBack}
        />
      )
    );
    expect(screen.getByRole("button", { name: "Finalize 2 submission(s)" })).toBeDisabled();

    // Errored batch recovery (#1270): matchesFrozen=true but canFinalize=true keeps Finalize enabled.
    rerender(
      wrap(
        <ReviewSummary
          rows={rows}
          ctx={ctx}
          unfinalizedCount={2}
          flaggedCount={1}
          unreviewedCount={1}
          createdCount={1}
          canFinalize={true}
          matchesFrozen={true}
          busy={false}
          error={null}
          onFinalize={onFinalize}
          onBack={onBack}
        />
      )
    );
    const finalizeBtn = screen.getByRole("button", { name: "Finalize 2 submission(s)" });
    expect(finalizeBtn).toBeEnabled();

    // While busy (S8 active), Finalize shows loading and is disabled, Back to review is disabled, and Esc is ignored.
    rerender(
      wrap(
        <ReviewSummary
          rows={rows}
          ctx={ctx}
          unfinalizedCount={2}
          flaggedCount={1}
          unreviewedCount={1}
          createdCount={1}
          canFinalize={true}
          matchesFrozen={false}
          busy={true}
          error={null}
          onFinalize={onFinalize}
          onBack={onBack}
        />
      )
    );
    expect(finalizeBtn).toBeDisabled();
    expect(finalizeBtn).toHaveAttribute("data-loading");
    expect(screen.getByRole("button", { name: "Back to review" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe("Review Summary leftover warning", () => {
  const ctx = buildCategorizeContext(
    mockRoster.map((r) => ({ profile_id: r.private_profile_id, name: r.profiles.name }))
  );
  const rows = fullBatchRows().map((r) => toReviewView(r, ctx));
  const summary = (props: { flagged: number; unreviewed: number; canFinalize: boolean; matchesFrozen?: boolean }) =>
    wrap(
      <ReviewSummary
        rows={rows}
        ctx={ctx}
        unfinalizedCount={1}
        flaggedCount={props.flagged}
        unreviewedCount={props.unreviewed}
        createdCount={0}
        canFinalize={props.canFinalize}
        matchesFrozen={props.matchesFrozen ?? false}
        busy={false}
        error={null}
        onFinalize={jest.fn()}
        onBack={jest.fn()}
      />
    );
  const warning = /will not get a submission/;

  it("warns that flagged and unreviewed exams are locked out once the batch is finalized", () => {
    render(summary({ flagged: 1, unreviewed: 2, canFinalize: true }));
    expect(screen.getByText(warning)).toHaveTextContent(
      "3 exam(s) will not get a submission (1 flagged, 2 not yet reviewed). After you finalize, this batch is locked"
    );
    expect(screen.queryByText(/Only validated exams/)).toBeNull();
  });

  it("keeps the plain note when nothing is left over or the batch cannot be finalized", () => {
    const { rerender } = render(summary({ flagged: 0, unreviewed: 0, canFinalize: true }));
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.getByText(/Only validated exams/)).toBeInTheDocument();

    rerender(summary({ flagged: 1, unreviewed: 1, canFinalize: false, matchesFrozen: true }));
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.getByText(/Only validated exams/)).toBeInTheDocument();
  });
});

describe("Finalize Progress Dialog S8 (SCRUM-19, F14, I9, #1262)", () => {
  it("opens S8 on Finalize, blocks double-click duplicate RPC calls, and displays progress", async () => {
    let settleRpc!: (r: { data: number; error: null }) => void;
    mockRpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          settleRpc = resolve;
        })
    );
    const onBatchChanged = jest.fn();
    const { rerender } = render(
      wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={onBatchChanged} />)
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create 2 submission(s)" }));
    const finalizeBtn = await screen.findByRole("button", { name: "Finalize 2 submission(s)" });

    // Rapid double click before state re-renders sends only one RPC.
    fireEvent.click(finalizeBtn);
    fireEvent.click(finalizeBtn);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("enqueue_exam_finalize", { p_batch_id: 5 });

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Creating submissions")).toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Creating submissions…");

    // Pressing Escape cannot dismiss S8 or return to S3 while submitting.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    // Settle RPC: batch transitions to finalizing; progress shows created of confirmed.
    // Note: rows 1, 2, 4 are confirmed (3 total), row 4 is already finalized (1 of 3 created).
    await act(async () => settleRpc({ data: 2, error: null }));
    await waitFor(() => expect(onBatchChanged).toHaveBeenCalledTimes(1));
    rerender(wrap(<MatchReview batchId={5} classId={7} batchStatus="finalizing" onBatchChanged={onBatchChanged} />));

    expect(await screen.findByText("Creating submissions: 1 of 3")).toBeInTheDocument();
    // Unambiguous: MatchReview suppresses inline finalizing text while S8 is open.
    expect(screen.getAllByText("Creating submissions: 1 of 3")).toHaveLength(1);
    // Still no premature "Submissions created" toast while finalizing.
    expect(mockToaster.success).not.toHaveBeenCalled();
  });
});

describe("Finalization outcomes (D6, F15, I10)", () => {
  it("closes S8 and returns to S3 with 'Submissions created' when the batch completes", async () => {
    jest.useFakeTimers();
    try {
      mockBatches = [{ id: 5, status: "review", total_pages: 5, pages_per_exam: 1, error: null }];
      mockRpc.mockImplementation(async () => {
        mockBatches = [{ id: 5, status: "finalizing", total_pages: 5, pages_per_exam: 1, error: null }];
        return { data: 2, error: null };
      });

      render(wrap(<ExamScansPage />));
      fireEvent.click(await screen.findByRole("button", { name: "Create 2 submission(s)" }));
      fireEvent.click(await screen.findByRole("button", { name: "Finalize 2 submission(s)" }));

      // S8 is open while the batch is finalizing.
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(await screen.findByText("Creating submissions: 1 of 3")).toBeInTheDocument();

      // Worker completes the batch and creates the remaining submissions.
      mockBatches = [{ id: 5, status: "completed", total_pages: 5, pages_per_exam: 1, error: null }];
      mockRows[0] = { ...mockRows[0], submission_id: 101, finalized_at: "2026-12-01T00:01:00Z" };
      mockRows[1] = { ...mockRows[1], submission_id: 102, finalized_at: "2026-12-01T00:01:00Z" };
      await act(async () => jest.advanceTimersByTime(4000));

      // S8 closes, S7 exits back to S3, and the parent batch badge shows "Submissions created".
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(screen.queryByRole("region", { name: "Review summary" })).toBeNull();
      expect(screen.getByRole("group", { name: "Show exams by category" })).toBeInTheDocument();
      expect(screen.getByText("Submissions created")).toBeInTheDocument();
      expect(mockToaster.success).toHaveBeenCalledWith({ title: "Submissions created" });
    } finally {
      jest.useRealTimers();
    }
  });

  it("closes S8 and returns to S7 with a descriptive error (and never shows success) when enqueue_exam_finalize fails", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "batch is already being processed" } });
    const onBatchChanged = jest.fn();
    render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={onBatchChanged} />));

    fireEvent.click(await screen.findByRole("button", { name: "Create 2 submission(s)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finalize 2 submission(s)" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const summary = await screen.findByRole("region", { name: "Review summary" });
    const alert = within(summary).getByRole("alert");
    expect(alert).toHaveTextContent(/batch is already being processed/i);
    expect(mockToaster.error).toHaveBeenCalledWith(expect.objectContaining({ title: "Finalize failed" }));
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(screen.queryByText(/Submissions created/i)).toBeNull();
    expect(onBatchChanged).toHaveBeenCalledTimes(1);
  });

  it("closes S8 and returns to S7 with an error alert (and never shows success) when batchStatus transitions to error", async () => {
    const onBatchChanged = jest.fn();
    const { rerender } = render(
      wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={onBatchChanged} />)
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create 2 submission(s)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finalize 2 submission(s)" }));

    await waitFor(() => expect(onBatchChanged).toHaveBeenCalledTimes(1));
    rerender(wrap(<MatchReview batchId={5} classId={7} batchStatus="finalizing" onBatchChanged={onBatchChanged} />));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    // Backend worker fails and marks the batch as error.
    rerender(wrap(<MatchReview batchId={5} classId={7} batchStatus="error" onBatchChanged={onBatchChanged} />));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const summary = await screen.findByRole("region", { name: "Review summary" });
    const alert = within(summary).getByRole("alert");
    expect(alert).toHaveTextContent(/Submission creation failed/i);
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(screen.queryByText(/Submissions created/i)).toBeNull();
  });
});
