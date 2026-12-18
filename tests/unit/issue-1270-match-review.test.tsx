/**
 * #1270: match review at roster scale, with a next step for unmatched exams and for an errored batch.
 * The browser flows (search with the real picker, Create and Retry from an errored batch) are in
 * tests/e2e/exam-scan-review-ui.spec.ts. Named issue-* so CI's e2e-local lane runs it.
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

type Result = { data?: unknown; error?: { message: string } | null; count?: number | null };
const mockResults: Record<string, () => Result> = {};
const mockUpdates: Record<string, unknown>[] = [];

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "order", "not", "maybeSingle", "limit"]) chain[method] = () => chain;
  chain.update = (payload: Record<string, unknown>) => {
    mockUpdates.push(payload);
    return chain;
  };
  chain.then = (resolve: (r: Result) => unknown) =>
    Promise.resolve(mockResults[table]?.() ?? { data: [] }).then(resolve);
  return chain;
}
jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: jest.fn() })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useParams: () => ({ course_id: "7", assignment_id: "9" }) }));
jest.mock("@/lib/exam/examClient", () => ({ uploadExamScanBatch: jest.fn() }));
// Staff error wording reads the course role (useStaffErrorRole), which needs a ClassProfileProvider.
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));
jest.mock("@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/ExamFeatureGate", () => ({
  ExamFeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));

import ExamScansPage from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/scans/page";
import MatchReview from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview";

const wrap = (ui: React.ReactElement) => <ChakraProvider value={defaultSystem}>{ui}</ChakraProvider>;

/** Opens a row's student picker (SCRUM-14) and returns its search box, which has focus. */
async function openPicker(picker: HTMLElement) {
  fireEvent.click(picker);
  return screen.findByLabelText("Search students");
}

// 200 students, listed out of order; Clark Johnson is one of them.
const roster = Array.from({ length: 199 }, (_, i) => ({
  private_profile_id: `p${i}`,
  profiles: {
    name: `Student ${String(199 - i).padStart(3, "0")}`,
    sortable_name: `${String(199 - i).padStart(3, "0")}, Student`
  }
})).concat([{ private_profile_id: "clark", profiles: { name: "Clark Johnson", sortable_name: "Johnson, Clark" } }]);
const unmatchedRow = {
  id: 1,
  exam_id: 3,
  exam_index: 0,
  detected_name: null,
  detected_sis_id: null,
  matched_profile_id: null,
  match_confidence: 0,
  match_status: "unmatched",
  submission_id: null,
  finalized_at: null
};

beforeAll(() => {
  // jsdom has no ResizeObserver; Chakra's popover positioning uses it (same shim as the survey tests).
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  mockUpdates.length = 0;
  mockResults.user_roles = () => ({ data: roster, error: null });
  mockResults.exam_scanned_submissions = () => ({ data: [unmatchedRow], error: null });
});

test("an unmatched exam says what to do, and the picker finds one student among 200 by typing", async () => {
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  expect(await screen.findByText(/1 exam\(s\) need a student\. Pick one in the Student column/)).toBeInTheDocument();
  expect(within(screen.getByRole("table")).getByText("Needs Attention")).toBeInTheDocument();

  const picker = screen.getByLabelText("Student for exam #1");
  await waitFor(() => expect(picker).not.toBeDisabled());
  const search = await openPicker(picker);
  await waitFor(() => expect(search).toHaveFocus());
  fireEvent.change(search, { target: { value: "cla" } });
  const options = await screen.findAllByRole("option");
  expect(options.map((o) => o.textContent)).toEqual(["Clark Johnson"]);
  fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
  await waitFor(() => expect(mockUpdates).toContainEqual(expect.objectContaining({ matched_profile_id: "clark" })));
});

test("the picker lists the roster sorted by sortable name", async () => {
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  const picker = await screen.findByLabelText("Student for exam #1");
  await waitFor(() => expect(picker).not.toBeDisabled());
  await openPicker(picker);
  const options = await screen.findAllByRole("option");
  expect(options).toHaveLength(200);
  expect(options[0]).toHaveTextContent("Student 001");
  expect(options[199]).toHaveTextContent("Clark Johnson"); // "Johnson, Clark" sorts after "199, Student"
});

test("an errored batch keeps its matches on screen and offers Retry processing", async () => {
  mockResults.exams = () => ({ data: { id: 3, num_pages: 1 }, error: null });
  mockResults.exam_scan_batches = () => ({
    data: [{ id: 5, status: "error", total_pages: 1, pages_per_exam: 1, error: "finalize failed" }],
    error: null
  });
  mockResults.exam_scanned_submissions = () => ({
    data: [{ ...unmatchedRow, matched_profile_id: "clark", match_status: "confirmed", detected_name: "Clark Johnson" }],
    error: null
  });
  render(wrap(<ExamScansPage />));
  expect(await screen.findByRole("button", { name: "Retry processing" })).toBeInTheDocument();
  expect(screen.getByText(/Confirmed matches are kept/)).toBeInTheDocument();
  const table = await screen.findByRole("table");
  expect(within(table).getByText("Validated")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create 1 submission(s)" })).toBeEnabled();
});

test("an errored batch is read-only, and an incomplete upload asks for a new upload instead of Retry", async () => {
  mockResults.exams = () => ({ data: { id: 3, num_pages: 1 }, error: null });
  mockResults.exam_scan_batches = () => ({
    data: [
      { id: 5, status: "error", total_pages: 1, pages_per_exam: 1, error: "finalize failed" },
      { id: 4, status: "error", total_pages: 2, pages_per_exam: 1, error: "incomplete upload: network" }
    ],
    error: null
  });
  mockResults.exam_scanned_submissions = () => ({
    data: [{ ...unmatchedRow, matched_profile_id: "clark", match_status: "confirmed", detected_name: "Clark Johnson" }],
    error: null
  });
  render(wrap(<ExamScansPage />));
  expect(await screen.findAllByRole("button", { name: "Retry processing" })).toHaveLength(1);
  expect(screen.getByText(/Upload the PDF again as a new batch/)).toBeInTheDocument();
  for (const picker of await screen.findAllByLabelText("Student for exam #1")) expect(picker).toBeDisabled();
  for (const b of screen.getAllByRole("button", { name: /^(Confirm|Flag|Unflag)$/ })) expect(b).toBeDisabled();
});

test("clearing a pick makes the exam unmatched; choosing the same student again changes nothing", async () => {
  mockResults.exam_scanned_submissions = () => ({
    data: [{ ...unmatchedRow, matched_profile_id: "clark", match_status: "confirmed", detected_name: "Clark Johnson" }],
    error: null
  });
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  const picker = await screen.findByLabelText("Student for exam #1");
  expect((await screen.findAllByText("Clark Johnson")).length).toBeGreaterThan(1); // scanned name + picked value

  const search = await openPicker(picker);
  fireEvent.change(search, { target: { value: "Clark" } });
  await screen.findAllByRole("option");
  fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
  await new Promise((r) => setTimeout(r, 50));
  expect(mockUpdates).toEqual([]);

  // The clear control removes the pick.
  fireEvent.click(screen.getByRole("button", { name: "Clear Student for exam #1" }));
  await waitFor(() =>
    expect(mockUpdates).toContainEqual({ matched_profile_id: null, match_status: "unmatched", match_confidence: null })
  );
});

test("a row matched to someone missing from the roster says so instead of looking empty", async () => {
  mockResults.user_roles = () => ({ data: roster.slice(0, 3), error: null });
  mockResults.exam_scanned_submissions = () => ({
    data: [{ ...unmatchedRow, matched_profile_id: "clark", match_status: "suggested" }],
    error: null
  });
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  expect(await screen.findByText("Student not on the roster")).toBeInTheDocument();
});

test("search matches names only, not the profile ids behind them", async () => {
  // Real profile ids are UUIDs; hex fragments like "ed" or "abe" appear in many of them.
  const uuid = (i: number) => `${i.toString(16).padStart(8, "0")}-0000-4000-8000-0000000000ed`;
  mockResults.user_roles = () => ({
    data: Array.from({ length: 199 }, (_, i) => ({
      private_profile_id: uuid(i),
      profiles: { name: `Student ${i}`, sortable_name: `${i}, Student` }
    })).concat([{ private_profile_id: uuid(999), profiles: { name: "Ed Park", sortable_name: "Park, Ed" } }]),
    error: null
  });
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  const picker = await screen.findByLabelText("Student for exam #1");
  await waitFor(() => expect(picker).not.toBeDisabled());
  const search = await openPicker(picker);
  fireEvent.change(search, { target: { value: "ed" } });
  const options = await screen.findAllByRole("option");
  expect(options.map((o) => o.textContent)).toEqual(["Ed Park"]);
});

test("two students with the same name are told apart in the picker, and the chosen one is saved", async () => {
  mockResults.user_roles = () => ({
    data: [
      {
        private_profile_id: "alex-a",
        profiles: { name: "Alex Chen", sortable_name: "Chen, Alex" },
        users: { email: "achen@school.edu" }
      },
      {
        private_profile_id: "alex-b",
        profiles: { name: "alex  CHEN", sortable_name: "Chen, Alex" },
        users: { email: "alex.chen2@school.edu" }
      },
      {
        private_profile_id: "dana",
        profiles: { name: "Dana Lee", sortable_name: "Lee, Dana" },
        users: { email: "dlee@school.edu" }
      }
    ],
    error: null
  });
  render(wrap(<MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />));
  const picker = await screen.findByLabelText("Student for exam #1");
  await waitFor(() => expect(picker).not.toBeDisabled());
  const search = await openPicker(picker);
  // An option's accessible name is its label, which carries the email for shared names.
  const labels = (await screen.findAllByRole("option")).map((o) => o.getAttribute("aria-label"));
  // Names compared as #1265 compares them (case, spacing): the two Alex Chens collide, Dana does not.
  expect(labels).toEqual(
    expect.arrayContaining(["Alex Chen (achen@school.edu)", "alex  CHEN (alex.chen2@school.edu)", "Dana Lee"])
  );
  expect(new Set(labels).size).toBe(labels.length);

  fireEvent.change(search, { target: { value: "alex.chen2" } });
  expect((await screen.findAllByRole("option")).map((o) => o.getAttribute("aria-label"))).toEqual([
    "alex  CHEN (alex.chen2@school.edu)"
  ]);
  fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
  await waitFor(() => expect(mockUpdates).toContainEqual(expect.objectContaining({ matched_profile_id: "alex-b" })));
});
