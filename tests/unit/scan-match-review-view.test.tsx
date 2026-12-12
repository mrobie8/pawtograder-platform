/**
 * Scan & Match redesign, SCRUM-10: what the review table shows. Renders MatchReview with Supabase
 * mocked, so the categories, selection and lock are checked through the real hook and components.
 *
 * Covers I1 (a category on every scan), I2 and F3 (clicking a row selects it), the Created lock, and
 * D4 as the team changed it in SCRUM-5: no confidence is shown, whatever value is stored.
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

type Row = {
  id: number;
  exam_index: number;
  detected_name: string | null;
  matched_profile_id: string | null;
  match_confidence: number | null;
  match_status: string;
  submission_id?: number | null;
};

// Every stored confidence the worker writes (1, 0.9, 0.6, 0.5, 0) and null, across every category.
const mockRows = (
  [
    {
      id: 1,
      exam_index: 0,
      detected_name: "Alice Smith",
      matched_profile_id: "alice",
      match_confidence: 1,
      match_status: "suggested"
    },
    {
      id: 2,
      exam_index: 1,
      detected_name: "Robert J",
      matched_profile_id: "bob",
      match_confidence: 0.9,
      match_status: "suggested"
    },
    {
      id: 3,
      exam_index: 2,
      detected_name: "Carol King",
      matched_profile_id: "carol",
      match_confidence: 0.6,
      match_status: "suggested"
    },
    {
      id: 4,
      exam_index: 3,
      detected_name: "Dan Wu",
      matched_profile_id: "alice",
      match_confidence: 0.5,
      match_status: "suggested"
    },
    {
      id: 5,
      exam_index: 4,
      detected_name: null,
      matched_profile_id: null,
      match_confidence: 0,
      match_status: "unmatched"
    },
    {
      id: 6,
      exam_index: 5,
      detected_name: "Bob Jones",
      matched_profile_id: "bob",
      match_confidence: null,
      match_status: "confirmed"
    },
    {
      id: 7,
      exam_index: 6,
      detected_name: "Smudge",
      matched_profile_id: null,
      match_confidence: null,
      match_status: "skipped"
    },
    {
      id: 8,
      exam_index: 7,
      detected_name: "Carol King",
      matched_profile_id: "carol",
      match_confidence: 1,
      match_status: "confirmed",
      submission_id: 99
    }
  ] satisfies Row[]
).map((r) => ({
  exam_id: 10,
  detected_sis_id: null,
  finalized_at: null,
  ...r,
  submission_id: r.submission_id ?? null
}));

const mockRoster = [
  { private_profile_id: "alice", profiles: { name: "Alice Smith", sortable_name: "Smith, Alice" }, users: null },
  { private_profile_id: "bob", profiles: { name: "Bob Jones", sortable_name: "Jones, Bob" }, users: null },
  { private_profile_id: "carol", profiles: { name: "Carol King", sortable_name: "King, Carol" }, users: null }
];

function mockChain(table: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "order", "update", "limit", "maybeSingle"])
    chain[method] = () => chain;
  chain.then = (resolve: (r: unknown) => unknown) =>
    resolve({ data: table === "user_roles" ? mockRoster : mockRows, error: null });
  return chain;
}

jest.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ from: (table: string) => mockChain(table), rpc: jest.fn() })
}));
jest.mock("@/components/ui/toaster", () => ({ toaster: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/hooks/useStaffErrorRole", () => ({ useStaffErrorRole: () => "instructor" }));

import MatchReview from "@/app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview";

async function renderReview() {
  const view = render(
    <ChakraProvider value={defaultSystem}>
      <MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />
    </ChakraProvider>
  );
  // Wait for the roster too: until it loads, every suggestion is Needs Attention.
  await waitFor(() => expect(examRow(1)).toHaveTextContent("Confident"));
  return view;
}

/** The table row for exam #n, found by its first cell. */
function examRow(n: number): HTMLElement {
  const cell = screen.getByRole("cell", { name: `#${n}` });
  return cell.closest("tr") as HTMLElement;
}

describe("review categories on every scan (I1)", () => {
  it("labels each scan with its category", async () => {
    await renderReview();
    const expected = [
      "Confident",
      "Needs Attention",
      "Needs Attention",
      "Needs Attention",
      "Needs Attention",
      "Validated",
      "Flagged",
      "Created"
    ];
    expected.forEach((label, i) => expect(examRow(i + 1)).toHaveTextContent(label));
  });

  it("filters the table to one category, with a count on each filter button", async () => {
    await renderReview();
    const filters = screen.getByRole("group", { name: "Show exams by category" });
    expect(within(filters).getByRole("button", { name: "All (8)" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(filters).getByRole("button", { name: "Needs Attention (4)" }));
    expect(screen.queryByRole("cell", { name: "#1" })).toBeNull();
    for (const n of [2, 3, 4, 5]) expect(examRow(n)).toBeInTheDocument();
    fireEvent.click(within(filters).getByRole("button", { name: "Created (1)" }));
    expect(examRow(8)).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "#2" })).toBeNull();
  });
});

describe("review progress counter (I7)", () => {
  it("shows the reviewed scans out of the batch in the status region", async () => {
    await renderReview();
    // Validated #6, Flagged #7 and Created #8 are reviewed.
    expect(screen.getByRole("status")).toHaveTextContent("3 of 8 reviewed");
  });

  it("keeps counting the whole batch while a filter is on", async () => {
    await renderReview();
    const filters = screen.getByRole("group", { name: "Show exams by category" });
    fireEvent.click(within(filters).getByRole("button", { name: "Confident (1)" }));
    expect(screen.getByRole("status")).toHaveTextContent("3 of 8 reviewed");
  });
});

describe("no confidence is shown (D4, changed in SCRUM-5)", () => {
  it("shows no percentage, score or SIS-matched note at any stored confidence", async () => {
    const { container } = await renderReview();
    const table = container.querySelector("table") as HTMLElement;
    expect(table).not.toHaveTextContent(/%/);
    expect(table).not.toHaveTextContent(/confidence/i);
    expect(table).not.toHaveTextContent(/SIS matched/i);
    expect(table).not.toHaveTextContent(/\b(0\.\d|100)\b/);
  });

  it("still warns when the scanned name is not the chosen student's, without the SIS note", async () => {
    await renderReview();
    const warning = within(examRow(2)).getByText(/^Scan: “Robert J”/);
    expect(warning.textContent).toBe("Scan: “Robert J” · Selected: “Bob Jones”");
  });
});

describe("selecting a scan (F3, I2)", () => {
  it("highlights the clicked row, and only that row", async () => {
    await renderReview();
    expect(screen.queryAllByRole("row", { current: true })).toHaveLength(0);
    fireEvent.click(examRow(3));
    expect(examRow(3)).toHaveAttribute("aria-current", "true");
    fireEvent.click(examRow(5));
    expect(examRow(5)).toHaveAttribute("aria-current", "true");
    expect(examRow(3)).not.toHaveAttribute("aria-current");
  });

  it("keeps the row's actions available on the selected row", async () => {
    await renderReview();
    fireEvent.click(examRow(1));
    expect(within(examRow(1)).getByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(within(examRow(1)).getByRole("button", { name: "View scan" })).toBeEnabled();
  });

  it("does not select the row when the student picker is clicked", async () => {
    await renderReview();
    fireEvent.click(within(examRow(4)).getByLabelText("Student for exam #4"));
    expect(examRow(4)).not.toHaveAttribute("aria-current");
  });
});

describe("Created scans are locked", () => {
  it("disables the picker and the actions on a scan whose submission exists", async () => {
    await renderReview();
    const row = examRow(8);
    expect(within(row).getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(within(row).getByRole("button", { name: "Flag" })).toBeDisabled();
    expect(within(row).getByLabelText("Student for exam #8")).toBeDisabled();
  });

  it("leaves a Validated scan without a submission editable", async () => {
    await renderReview();
    expect(within(examRow(6)).getByLabelText("Student for exam #6")).toBeEnabled();
  });
});

describe("Ticket 17 — unavailable actions (I4)", () => {
  it("disables Confirm on an unmatched or flagged row with no student, but leaves Flag/Unflag available", async () => {
    await renderReview();
    const unmatched = within(examRow(5));
    expect(unmatched.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(unmatched.getByRole("button", { name: "Flag" })).toBeEnabled();
    const flagged = within(examRow(7));
    expect(flagged.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(flagged.getByRole("button", { name: "Unflag" })).toBeEnabled();
  });
});
