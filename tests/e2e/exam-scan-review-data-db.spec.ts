/**
 * Scan & Match redesign: the data-access layer (lib/exam/scanReviewData.ts) against the real database,
 * as a signed-in instructor, so row-level security and the match triggers apply.
 *
 * D1: what the layer loads is what the database holds. D2: decisions written through it are still
 * there when they are loaded again. Also that a guarded write from an out-of-date screen changes
 * nothing. Seeds rows directly; it needs a local Supabase but not the exam worker or the app.
 */
import { expect, test } from "@playwright/test";
import { addDays } from "date-fns";
import type { ScanRow } from "@/lib/exam/scanReview";
import { confirmMatch, loadRoster, loadScans, setMatch, skipScan } from "@/lib/exam/scanReviewData";
import { createAuthenticatedClient, createClass, createUserInClass, insertAssignment, supabase } from "./TestingUtils";

const COLUMNS =
  "id, exam_id, exam_index, detected_name, detected_sis_id, matched_profile_id, match_confidence, match_status, submission_id, finalized_at";

/** A course with an exam batch in review holding three scanned exams: suggested, unmatched, and confirmed. */
async function seedReviewBatch(label: string) {
  const course = await createClass({ name: `Scan review data ${label}` });
  const instructor = await createUserInClass({ role: "instructor", class_id: course.id });
  const alice = await createUserInClass({ role: "student", class_id: course.id, name: "Alice Data" });
  const bob = await createUserInClass({ role: "student", class_id: course.id, name: "Bob Data" });
  const assignment = await insertAssignment({
    class_id: course.id,
    name: `Scan review data exam ${label}`,
    assignment_type: "exam",
    due_date: addDays(new Date(), 7).toISOString()
  });
  const { data: examId, error: examErr } = await supabase.rpc("exam_create", {
    p_assignment_id: assignment.id,
    p_source_type: "pdf",
    p_num_pages: 1
  });
  expect(examErr).toBeNull();
  const { data: batch, error: batchErr } = await supabase
    .from("exam_scan_batches")
    .insert({ class_id: course.id, exam_id: examId as number, total_pages: 3, pages_per_exam: 1, status: "review" })
    .select("id")
    .single();
  expect(batchErr).toBeNull();
  const base = { class_id: course.id, exam_id: examId as number, batch_id: batch!.id };
  const { error: rowsErr } = await supabase.from("exam_scanned_submissions").insert([
    {
      ...base,
      exam_index: 0,
      detected_name: "Alice Data",
      detected_sis_id: "1001",
      matched_profile_id: alice.private_profile_id,
      match_confidence: 1,
      match_status: "suggested"
    },
    { ...base, exam_index: 1, detected_name: "Illegible", match_confidence: 0, match_status: "unmatched" },
    {
      ...base,
      exam_index: 2,
      detected_name: "Bob Data",
      matched_profile_id: bob.private_profile_id,
      match_confidence: 1,
      match_status: "confirmed"
    }
  ]);
  expect(rowsErr).toBeNull();
  const staff = await createAuthenticatedClient(instructor);
  return { course, alice, bob, batchId: batch!.id, staff };
}

/** The batch's rows as the database holds them, read with the admin client. */
async function storedRows(batchId: number): Promise<ScanRow[]> {
  const { data, error } = await supabase
    .from("exam_scanned_submissions")
    .select(COLUMNS)
    .eq("batch_id", batchId)
    .order("exam_index");
  expect(error).toBeNull();
  return data as ScanRow[];
}

test.describe("Scan & Match data access against the database", () => {
  test("D1: loads the batch's scans exactly as stored, and only this course's students", async () => {
    const { course, alice, bob, batchId, staff } = await seedReviewBatch("d1");
    const loaded = await loadScans(staff, batchId);
    expect(loaded.error).toBeNull();
    expect(loaded.data).toEqual(await storedRows(batchId));
    expect(loaded.data?.map((r) => r.exam_index)).toEqual([0, 1, 2]);

    // Another course's student never appears in this course's roster (D3).
    const other = await createClass({ name: "Scan review data other course" });
    const stranger = await createUserInClass({ role: "student", class_id: other.id, name: "Carol Elsewhere" });
    const roster = await loadRoster(staff, course.id);
    expect(roster.error).toBeNull();
    const ids = roster.data!.map((s) => s.profile_id);
    expect(ids).toEqual(expect.arrayContaining([alice.private_profile_id, bob.private_profile_id]));
    expect(ids).not.toContain(stranger.private_profile_id);
  });

  test("D2: a pick, a confirm and a skip are still there when the scans are loaded again", async () => {
    const { alice, bob, batchId, staff } = await seedReviewBatch("d2");
    const [suggested, unmatched] = (await loadScans(staff, batchId)).data!;

    expect(await confirmMatch(staff, { ...suggested, matched_profile_id: alice.private_profile_id })).toEqual({
      applied: true,
      error: null
    });
    expect(await setMatch(staff, unmatched, bob.private_profile_id)).toEqual({ applied: true, error: null });

    // Loaded again, as after a page refresh.
    const reloaded = (await loadScans(staff, batchId)).data!;
    expect(reloaded[0]).toMatchObject({ match_status: "confirmed", matched_profile_id: alice.private_profile_id });
    expect(reloaded[1]).toMatchObject({
      match_status: "suggested",
      matched_profile_id: bob.private_profile_id,
      match_confidence: null
    });

    expect(await skipScan(staff, reloaded[1])).toEqual({ applied: true, error: null });
    const afterSkip = (await loadScans(staff, batchId)).data!;
    expect(afterSkip[1]).toMatchObject({ match_status: "skipped", matched_profile_id: bob.private_profile_id });
    expect(afterSkip).toEqual(await storedRows(batchId));
  });

  test("a decision from an out-of-date screen changes nothing and comes back as not applied", async () => {
    const { bob, batchId, staff } = await seedReviewBatch("stale");
    const [shown] = (await loadScans(staff, batchId)).data!;

    // Another grader skips the exam after this screen loaded it.
    expect(await skipScan(staff, shown)).toEqual({ applied: true, error: null });

    expect(await confirmMatch(staff, { ...shown, matched_profile_id: shown.matched_profile_id! })).toEqual({
      applied: false,
      error: null
    });
    expect(await setMatch(staff, shown, bob.private_profile_id)).toEqual({ applied: false, error: null });
    const [now] = await storedRows(batchId);
    expect(now).toMatchObject({ match_status: "skipped", matched_profile_id: shown.matched_profile_id });
  });
});
