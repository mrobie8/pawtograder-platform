/**
 * Unit tests for F1 (Display Scan Batches): batch status labels and the Scan & Match batch list,
 * including empty state, missing template state, and load error retry.
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { scanBatchStatus } from "@/lib/exam/scanBatchStatus";

type Result = { data?: unknown; error?: { message: string } | null; count?: number | null };
const mockResults: Record<string, () => Result | Promise<Result>> = {};

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "order", "not", "maybeSingle", "update"]) chain[method] = () => chain;
  chain.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(mockResults[table]()).then(resolve, reject);
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: jest.fn() })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useParams: () => ({ course_id: "7", assignment_id: "9" }) }));
jest.mock("@/lib/exam/examClient", () => ({ uploadExamScanBatch: jest.fn() }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));
jest.mock("@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/ExamFeatureGate", () => ({
  ExamFeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));
jest.mock("@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview", () => ({
  __esModule: true,
  default: ({ batchId, batchStatus }: { batchId: number; batchStatus: string }) => (
    <div data-testid={`match-review-${batchId}`}>MatchReview ({batchStatus})</div>
  )
}));

import ExamScansPage from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/scans/page";

const wrap = (ui: React.ReactElement) => <ChakraProvider value={defaultSystem}>{ui}</ChakraProvider>;

beforeEach(() => {
  mockResults.exams = () => ({ data: { id: 1, num_pages: 2 }, error: null });
  mockResults.exam_scan_batches = () => ({ data: [], error: null });
  mockResults.exam_scan_pages = () => ({ count: 2, error: null });
});

describe("scanBatchStatus (F1)", () => {
  it("maps every backend batch status to its user-facing label and polling flag", () => {
    expect(scanBatchStatus("uploaded")).toMatchObject({ label: "Uploaded", working: false });
    expect(scanBatchStatus("ocr")).toMatchObject({ label: "Reading pages", working: true });
    expect(scanBatchStatus("matching")).toMatchObject({ label: "Matching names", working: true });
    expect(scanBatchStatus("review")).toMatchObject({ label: "Needs review", working: false });
    expect(scanBatchStatus("finalizing")).toMatchObject({ label: "Creating submissions", working: true });
    expect(scanBatchStatus("completed")).toMatchObject({ label: "Submissions created", working: false });
    expect(scanBatchStatus("error")).toMatchObject({ label: "Failed", working: false });
  });

  it("renders an unknown future status as-is without polling", () => {
    expect(scanBatchStatus("archived")).toEqual({ label: "archived", colorPalette: "gray", working: false });
  });
});

describe("ExamScansPage batch list (F1)", () => {
  it("displays all scan batches with their statuses, page counts, and available controls", async () => {
    mockResults.exam_scan_batches = () => ({
      data: [
        { id: 14, status: "uploaded", total_pages: 6, pages_per_exam: 2, error: null },
        { id: 13, status: "matching", total_pages: 4, pages_per_exam: 2, error: null },
        { id: 12, status: "review", total_pages: 10, pages_per_exam: 2, error: null },
        { id: 11, status: "completed", total_pages: 8, pages_per_exam: 2, error: null },
        { id: 10, status: "error", total_pages: 4, pages_per_exam: 2, error: "worker timed out" }
      ],
      error: null
    });

    render(wrap(<ExamScansPage />));

    expect(await screen.findByText("Batch #14")).toBeInTheDocument();
    expect(screen.getByText("Uploaded")).toBeInTheDocument();
    expect(screen.getByText("6 pages · 2/exam")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Process (OCR + match)" })).toBeInTheDocument();

    expect(screen.getByText("Batch #13")).toBeInTheDocument();
    expect(screen.getByText("Matching names")).toBeInTheDocument();
    expect(screen.getByText("Matching names to the roster…")).toBeInTheDocument();

    expect(screen.getByText("Batch #12")).toBeInTheDocument();
    expect(screen.getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByTestId("match-review-12")).toHaveTextContent("MatchReview (review)");

    expect(screen.getByText("Batch #11")).toBeInTheDocument();
    expect(screen.getByText("Submissions created")).toBeInTheDocument();
    expect(screen.getByTestId("match-review-11")).toHaveTextContent("MatchReview (completed)");

    expect(screen.getByText("Batch #10")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("worker timed out")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry processing" })).toBeInTheDocument();
    expect(screen.getByTestId("match-review-10")).toHaveTextContent("MatchReview (error)");
  });

  it("shows an empty state when no scan batches exist yet", async () => {
    render(wrap(<ExamScansPage />));
    expect(await screen.findByText("No scan batches yet.")).toBeInTheDocument();
  });

  it("prompts the instructor to upload a template when the exam has none", async () => {
    mockResults.exams = () => ({ data: null, error: null });
    render(wrap(<ExamScansPage />));
    expect(await screen.findByText(/No exam template yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Template & Regions" })).toHaveAttribute(
      "href",
      "/course/7/manage/assignments/9/exam/template"
    );
  });

  it("shows an error alert with Retry when loading the exam fails, then recovers on Retry", async () => {
    let fail = true;
    mockResults.exams = () =>
      fail
        ? { data: null, error: { message: "database unavailable" } }
        : { data: { id: 1, num_pages: 2 }, error: null };

    render(wrap(<ExamScansPage />));
    expect(await screen.findByRole("alert")).toHaveTextContent(/database unavailable/);

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No scan batches yet.")).toBeInTheDocument();
  });
});
