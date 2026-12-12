/**
 * Scan & Match redesign, SCRUM-17: the "Confirm all" spot-check (S4). Renders MatchReview with
 * Supabase mocked, recording every write, so it checks what the reviewer sees and what is sent.
 *
 * Covers F11 (opening it writes nothing), F12 (Yes confirms them in one update, No changes nothing),
 * I9 (busy while the update is out, and a second click sends nothing) and I10 (a failed update says so
 * and keeps the dialog open). Focus on Yes and Esc need a real browser's focus trap and key handling,
 * so exam-scan-match-redesign.spec.ts checks those (I6).
 */
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mockRows = [
  // #1 and #2 are Confident. #3's name disagrees and #4 was read from the SIS id only (0.9).
  { id: 1, exam_index: 0, detected_name: "Alice Smith", matched_profile_id: "alice", match_confidence: 1 },
  { id: 2, exam_index: 1, detected_name: "Bob Jones", matched_profile_id: "bob", match_confidence: 1 },
  { id: 3, exam_index: 2, detected_name: "Someone Else", matched_profile_id: "carol", match_confidence: 1 },
  { id: 4, exam_index: 3, detected_name: "Dan W", matched_profile_id: "dan", match_confidence: 0.9 }
].map((r) => ({
  exam_id: 10,
  detected_sis_id: null,
  match_status: "suggested",
  submission_id: null,
  finalized_at: null,
  ...r
}));

const mockRoster = ["alice:Alice Smith", "bob:Bob Jones", "carol:Carol King", "dan:Dan Wu"].map((s) => {
  const [id, name] = s.split(":");
  return { private_profile_id: id, profiles: { name, sortable_name: name }, users: null };
});

/** Every update the page sent, as the chain of calls that built it. */
const mockWrites: unknown[][][] = [];
/** What the next update resolves to; a test can replace it with a promise it settles later. */
let mockWriteResult: () => Promise<{ data: unknown; error: { message: string } | null }>;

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
      return mockWriteResult().then(resolve, reject);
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

beforeEach(() => {
  mockWrites.length = 0;
  mockWriteResult = async () => ({ data: [{ id: 1 }, { id: 2 }], error: null });
  jest.clearAllMocks();
});

async function renderReview(batchStatus = "review") {
  render(
    <ChakraProvider value={defaultSystem}>
      <MatchReview batchId={5} classId={7} batchStatus={batchStatus} onBatchChanged={jest.fn()} />
    </ChakraProvider>
  );
  // The roster loads after the rows; until then nothing is Confident.
  await waitFor(() => expect(confirmAllButton()).toHaveTextContent("Confirm all (2)"));
}

// hidden: the page behind an open dialog is aria-hidden, and the button is still there to check.
const confirmAllButton = () => screen.getByRole("button", { name: /^Confirm all/, hidden: true });

async function openSpotCheck() {
  fireEvent.click(confirmAllButton());
  return screen.findByRole("alertdialog");
}

describe("opening the spot-check (F11)", () => {
  it("lists exactly the Confident scans, with the name read and the student, and writes nothing", async () => {
    await renderReview();
    const dialog = await openSpotCheck();
    expect(within(dialog).getByText("Confirm 2 confident matches?")).toBeInTheDocument();
    const rows = within(dialog).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(["#1Alice SmithAlice Smith", "#2Bob JonesBob Jones"]);
    expect(dialog).not.toHaveTextContent(/Someone Else|Dan|%/);
    expect(mockWrites).toHaveLength(0);
  });

  it("is not offered while the batch is frozen", async () => {
    render(
      <ChakraProvider value={defaultSystem}>
        <MatchReview batchId={5} classId={7} batchStatus="finalizing" onBatchChanged={jest.fn()} />
      </ChakraProvider>
    );
    await waitFor(() => expect(confirmAllButton()).toHaveTextContent("Confirm all (2)"));
    expect(confirmAllButton()).toBeDisabled();
  });
});

describe("answering the spot-check (F12, I6)", () => {
  it("Yes confirms the listed scans in one guarded update, then closes", async () => {
    await renderReview();
    const dialog = await openSpotCheck();
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, confirm 2" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mockWrites).toHaveLength(1);
    expect(mockWrites[0]).toEqual(
      expect.arrayContaining([
        ["update", { match_status: "confirmed" }],
        ["in", "id", [1, 2]],
        ["eq", "match_status", "suggested"],
        ["eq", "match_confidence", 1]
      ])
    );
    expect(mockToaster.success).toHaveBeenCalledWith({ title: "Confirmed 2 exam(s)" });
  });

  it("No closes it and changes nothing", async () => {
    await renderReview();
    const dialog = await openSpotCheck();
    fireEvent.click(within(dialog).getByRole("button", { name: "No" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mockWrites).toHaveLength(0);
  });

  it("says how many were confirmed when some changed after it opened", async () => {
    mockWriteResult = async () => ({ data: [{ id: 2 }], error: null });
    await renderReview();
    const dialog = await openSpotCheck();
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, confirm 2" }));
    await waitFor(() =>
      expect(mockToaster.error).toHaveBeenCalledWith(expect.objectContaining({ title: "Confirmed 1 of 2 exam(s)" }))
    );
  });
});

describe("while the update is out (I9)", () => {
  it("shows Yes as busy, disables No, and sends one update however many times Yes is clicked", async () => {
    let settle!: () => void;
    mockWriteResult = () =>
      new Promise((resolve) => {
        settle = () => resolve({ data: [{ id: 1 }, { id: 2 }], error: null });
      });
    await renderReview();
    const dialog = await openSpotCheck();
    const yes = within(dialog).getByRole("button", { name: "Yes, confirm 2" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(yes).toBeDisabled());
    expect(yes).toHaveAttribute("data-loading");
    expect(confirmAllButton()).toBeDisabled();
    // No can't close it while the update is out, so the result has somewhere to show.
    expect(within(dialog).getByRole("button", { name: "No" })).toBeDisabled();
    await act(async () => settle());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mockWrites).toHaveLength(1);
  });
});

describe("when the update fails (I10)", () => {
  it("keeps the dialog open and says nothing was confirmed", async () => {
    mockWriteResult = async () => ({ data: null, error: { message: "the batch is being finalized" } });
    await renderReview();
    const dialog = await openSpotCheck();
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, confirm 2" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Nothing was confirmed: the batch is being finalized"
    );
    expect(mockToaster.success).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Yes, confirm 2" })).toBeEnabled();
  });
});

describe("Ticket 17: stale or rejected spot-check", () => {
  it("disables Yes if the batch freezes while the dialog is open", async () => {
    const { rerender } = render(
      <ChakraProvider value={defaultSystem}>
        <MatchReview batchId={5} classId={7} batchStatus="review" onBatchChanged={jest.fn()} />
      </ChakraProvider>
    );
    await waitFor(() => expect(confirmAllButton()).toBeEnabled());
    const dialog = await openSpotCheck();
    rerender(
      <ChakraProvider value={defaultSystem}>
        <MatchReview batchId={5} classId={7} batchStatus="finalizing" onBatchChanged={jest.fn()} />
      </ChakraProvider>
    );
    const yes = within(dialog).getByRole("button", { name: "Yes, confirm 2" });
    expect(yes).toBeDisabled();
    fireEvent.click(yes);
    expect(mockWrites).toHaveLength(0);
  });

  it("handles a rejected request without a success toast", async () => {
    mockWriteResult = async () => {
      throw new Error("Confirmation connection lost");
    };
    await renderReview();
    const dialog = await openSpotCheck();
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, confirm 2" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Confirmation connection lost");
    expect(mockToaster.success).not.toHaveBeenCalled();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Yes, confirm 2" })).toBeEnabled());
  });
});
