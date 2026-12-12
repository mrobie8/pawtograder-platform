import { findDuplicate } from "@/lib/exam/scanDuplicates";
import { reassignStudent } from "@/lib/exam/scanReviewData";

type Scan = { id: number; match_status: string; matched_profile_id: string | null };
const scan = (id: number, match_status: string, matched_profile_id: string | null): Scan => ({
  id,
  match_status,
  matched_profile_id
});

describe("duplicate detection (F7)", () => {
  it("finds the confirmed scan that already holds the chosen student", () => {
    const scans = [scan(1, "confirmed", "alice"), scan(2, "suggested", "bob")];
    expect(findDuplicate(scans, 2, "alice")).toBe(scans[0]);
  });
  it("ignores a confirmed match on the scan being edited", () => {
    expect(findDuplicate([scan(1, "confirmed", "alice")], 1, "alice")).toBeNull();
  });
  it("ignores students matched only by a suggestion, not a confirmation", () => {
    expect(findDuplicate([scan(1, "suggested", "alice"), scan(3, "skipped", "alice")], 2, "alice")).toBeNull();
  });
  it("returns no conflict when the student is unassigned", () => {
    expect(findDuplicate([scan(1, "confirmed", null)], 2, null)).toBeNull();
    expect(findDuplicate([scan(1, "confirmed", "alice")], 2, "bob")).toBeNull();
  });
});

describe("duplicate reassignment (F8, F9)", () => {
  const other = {
    id: 1,
    exam_id: 1,
    exam_index: 0,
    detected_name: null,
    detected_sis_id: null,
    matched_profile_id: "alice",
    match_confidence: null,
    match_status: "confirmed",
    submission_id: null,
    finalized_at: null
  };
  /** A Supabase stub whose update chain resolves to the given rows (or error) and records the update. */
  function stub(result: { data: { id: number }[] | null; error: { message: string } | null }) {
    const updates: unknown[] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "is"]) chain[m] = () => chain;
    chain.select = () => Promise.resolve(result);
    const client = {
      from: () => ({
        update: (v: unknown) => {
          updates.push(v);
          return chain;
        }
      })
    };
    return { client: client as never, updates };
  }

  it("clears the other scan's student, then runs the second write (F8)", async () => {
    const { client, updates } = stub({ data: [{ id: 1 }], error: null });
    const finish = jest.fn().mockResolvedValue({ applied: true, error: null });
    expect(await reassignStudent(client, other, finish)).toEqual({ status: "done" });
    expect(updates).toEqual([{ matched_profile_id: null, match_status: "unmatched", match_confidence: null }]);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when clearing the other scan fails (F9)", async () => {
    const { client } = stub({ data: null, error: { message: "boom" } });
    const finish = jest.fn();
    expect(await reassignStudent(client, other, finish)).toEqual({ status: "nothing_changed", error: "boom" });
    expect(finish).not.toHaveBeenCalled();
  });

  it("changes nothing when the other scan changed since it was shown", async () => {
    const { client } = stub({ data: [], error: null });
    const finish = jest.fn();
    expect((await reassignStudent(client, other, finish)).status).toBe("nothing_changed");
    expect(finish).not.toHaveBeenCalled();
  });

  it("reports half_done when the second write fails after the first succeeded", async () => {
    const { client } = stub({ data: [{ id: 1 }], error: null });
    const finish = jest.fn().mockResolvedValue({ applied: false, error: "offline" });
    expect(await reassignStudent(client, other, finish)).toEqual({ status: "half_done", error: "offline" });
  });
});
