/**
 * Every read and write the Scan & Match review screen sends to Supabase. The useScanReview hook calls
 * these; no component talks to Supabase directly.
 *
 * Decisions are written against what the reviewer was shown (#1265, #1270): each write carries the
 * shown values as conditions, so if another grader or the worker changed the row after it was shown,
 * the write matches no row instead of overwriting that change. A write that matched nothing comes back
 * as `applied: false` for the caller to report.
 *
 * Kept apart from examClient.ts on purpose: tests mock that module down to uploadExamScanBatch.
 */
import type { Database } from "@/utils/supabase/SupabaseTypes";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConfidentScan, RosterStudent, ScanRow } from "./scanReview";

type Client = SupabaseClient<Database>;

/** A read: the rows, or the error message when the request failed. */
export type LoadResult<T> = { data: T; error: null } | { data: null; error: string };

/** A guarded write: whether it matched the row as shown, or the error message when the request failed. */
export type WriteResult = { applied: boolean; error: null } | { applied: false; error: string };

type Filterable<Q> = { eq(column: string, value: string): Q; is(column: string, value: null): Q };
/**
 * A condition that the column still holds the value the reviewer was shown (null-aware: `eq` never
 * matches null).
 */
function asShown<Q extends Filterable<Q>>(query: Q, column: string, value: string | null): Q {
  return value === null ? query.is(column, null) : query.eq(column, value);
}

function writeResult({ data, error }: { data: { id: number }[] | null; error: { message: string } | null }) {
  return error ? ({ applied: false, error: error.message } as const) : { applied: !!data?.length, error: null };
}

/** The batch's scanned exams, in exam order. */
export async function loadScans(supabase: Client, batchId: number): Promise<LoadResult<ScanRow[]>> {
  const { data, error } = await supabase
    .from("exam_scanned_submissions")
    .select(
      "id, exam_id, exam_index, detected_name, detected_sis_id, matched_profile_id, match_confidence, match_status, submission_id, finalized_at"
    )
    .eq("batch_id", batchId)
    .order("exam_index");
  if (error) return { data: null, error: error.message };
  return { data: (data ?? []) as ScanRow[], error: null };
}

/** The course's students: the people a scanned exam can be matched to. */
export async function loadRoster(supabase: Client, classId: number): Promise<LoadResult<RosterStudent[]>> {
  const { data, error } = await supabase
    .from("user_roles")
    .select(
      "private_profile_id, profiles!user_roles_private_profile_id_fkey(name, sortable_name), users!user_roles_user_id_fkey1(email)"
    )
    .eq("class_id", classId)
    .eq("role", "student");
  if (error) return { data: null, error: error.message };
  return {
    data: (data ?? [])
      .filter((s) => s.private_profile_id)
      .map((s) => ({
        profile_id: s.private_profile_id as string,
        name: (s.profiles as unknown as { name: string | null } | null)?.name ?? null,
        sortable_name: (s.profiles as unknown as { sortable_name: string | null } | null)?.sortable_name ?? null,
        email: (s.users as unknown as { email: string | null } | null)?.email ?? null
      })),
    error: null
  };
}

/**
 * Picks a student for the scan (or clears it with null), over the match that was on screen. Clears the
 * stored confidence: the worker's confidence was for the student it suggested, not this one (#1265).
 */
export async function setMatch(supabase: Client, row: ScanRow, profileId: string | null): Promise<WriteResult> {
  let update = supabase
    .from("exam_scanned_submissions")
    .update({
      matched_profile_id: profileId,
      match_status: profileId ? "suggested" : "unmatched",
      match_confidence: null
    })
    .eq("id", row.id)
    .eq("match_status", row.match_status);
  update = asShown(update, "matched_profile_id", row.matched_profile_id);
  return writeResult(await update.select("id"));
}

/** How far a reassignment got, so the caller can tell "nothing changed" from "student on neither scan". */
export type ReassignResult =
  | { status: "done" }
  | { status: "nothing_changed"; error: string }
  | { status: "half_done"; error: string };

/**
 * Moves a student from one confirmed scan to another (SCRUM-16): clears the other scan's student
 * first, then sets this one. Two client writes, each guarded by what the reviewer was shown, and not
 * atomic: if the second fails after the first succeeded the student is on neither scan ("half_done").
 * The backend refuses to finalize a batch with two confirmed scans for one student, so the order
 * never lets a duplicate through. `finish` is the second write: the pick (setMatch) or the confirm.
 */
export async function reassignStudent(
  supabase: Client,
  other: ScanRow,
  finish: () => Promise<WriteResult>
): Promise<ReassignResult> {
  const cleared = await setMatch(supabase, other, null);
  if (cleared.error !== null) return { status: "nothing_changed", error: cleared.error };
  if (!cleared.applied) return { status: "nothing_changed", error: "The other exam changed. Check it again." };
  try {
    const result = await finish();
    if (result.error !== null) return { status: "half_done", error: result.error };
    if (!result.applied) return { status: "half_done", error: "This exam changed while you were choosing." };
  } catch (e) {
    return { status: "half_done", error: e instanceof Error ? e.message : String(e) };
  }
  return { status: "done" };
}

/**
 * Confirms the scan's student. Conditional on the student, and the name and SIS id read from the
 * paper, which decided whether an acknowledgment was needed; the worker can rewrite those on an
 * unconfirmed row. Also on the status shown, so another grader's newer Skip is not overwritten from an
 * older screen (#1270). Already confirmed is accepted too, so a second click sent before the first
 * one's reload is a no-op, not a reported conflict.
 */
export async function confirmMatch(
  supabase: Client,
  row: ScanRow & { matched_profile_id: string }
): Promise<WriteResult> {
  let update = supabase
    .from("exam_scanned_submissions")
    .update({ match_status: "confirmed" })
    .eq("id", row.id)
    .in("match_status", [row.match_status, "confirmed"])
    .eq("matched_profile_id", row.matched_profile_id);
  update = asShown(update, "detected_name", row.detected_name);
  update = asShown(update, "detected_sis_id", row.detected_sis_id);
  return writeResult(await update.select("id"));
}

/** A bulk write: how many rows it changed, or the error message when the request failed. */
export type BulkWriteResult = { confirmed: number; error: null } | { confirmed: 0; error: string };

/**
 * Confirms the spot-checked Confident scans in one update (SCRUM-17). Guarded the way the screen
 * decided they were Confident: still suggested, still stored as "SIS id and name agree" (1), and each
 * still on the student the reviewer was shown, so a row another grader or the worker changed after the
 * spot-check opened is left alone. Picking a student clears the stored confidence (setMatch), so a
 * hand-picked row can never pass. Returns how many rows it confirmed, which may be fewer than given.
 */
export async function confirmConfidentScans(
  supabase: Client,
  rows: readonly ConfidentScan[]
): Promise<BulkWriteResult> {
  if (rows.length === 0) return { confirmed: 0, error: null };
  // Profile ids are UUIDs and ids are integers, so neither needs quoting in the PostgREST filter.
  const shownStudents = rows.map((r) => `and(id.eq.${r.id},matched_profile_id.eq.${r.matched_profile_id})`).join(",");
  const { data, error } = await supabase
    .from("exam_scanned_submissions")
    .update({ match_status: "confirmed" })
    .in(
      "id",
      rows.map((r) => r.id)
    )
    .eq("match_status", "suggested")
    .eq("match_confidence", 1)
    .or(shownStudents)
    .select("id");
  if (error) return { confirmed: 0, error: error.message };
  return { confirmed: data?.length ?? 0, error: null };
}

/** Skips (flags) the scan as it was shown. A skipped scan is left out of submission creation. */
export async function skipScan(supabase: Client, row: ScanRow): Promise<WriteResult> {
  let update = supabase
    .from("exam_scanned_submissions")
    .update({ match_status: "skipped" })
    .eq("id", row.id)
    .eq("match_status", row.match_status);
  update = asShown(update, "matched_profile_id", row.matched_profile_id);
  return writeResult(await update.select("id"));
}

/**
 * Unflags a flagged (skipped) scan as it was shown (SCRUM-15), returning it to suggested when a
 * student is still matched or unmatched otherwise. Refuses rows that already have a submission.
 */
export async function unflagScan(supabase: Client, row: ScanRow): Promise<WriteResult> {
  let update = supabase
    .from("exam_scanned_submissions")
    .update({ match_status: row.matched_profile_id ? "suggested" : "unmatched" })
    .eq("id", row.id)
    .eq("match_status", "skipped")
    .is("submission_id", null);
  update = asShown(update, "matched_profile_id", row.matched_profile_id);
  return writeResult(await update.select("id"));
}

/**
 * Unconfirms a Validated (confirmed) scan as it was shown, keeping its student as a suggestion.
 * Clears the stored confidence so the row goes back to Needs Attention, not Confident: a reviewer
 * who took back a confirmation should look at the scan again, and it should not be confirmable in
 * bulk. Refuses rows that already have a submission or have been finalized.
 */
export async function unconfirmScan(supabase: Client, row: ScanRow): Promise<WriteResult> {
  let update = supabase
    .from("exam_scanned_submissions")
    .update({ match_status: row.matched_profile_id ? "suggested" : "unmatched", match_confidence: null })
    .eq("id", row.id)
    .eq("match_status", "confirmed")
    .is("submission_id", null)
    .is("finalized_at", null);
  update = asShown(update, "matched_profile_id", row.matched_profile_id);
  return writeResult(await update.select("id"));
}

/**
 * Queues submission creation for the batch's confirmed, unfinalized exams and moves the batch to
 * finalizing. Returns how many were queued. Throws the PostgREST error when the database refuses.
 */
export async function enqueueFinalize(supabase: Client, batchId: number): Promise<number> {
  const { data, error } = await supabase.rpc("enqueue_exam_finalize", { p_batch_id: batchId });
  if (error) throw error;
  return data ?? 0;
}

export type IdentityRegion = Pick<
  Database["public"]["Tables"]["exam_question_regions"]["Row"],
  "kind" | "page_number" | "x" | "y" | "width" | "height"
>;
export type ScanPage = { image_path: string; width: number; height: number };

export async function loadIdentityRegions(client: Client, examId: number) {
  const { data, error } = await client
    .from("exam_question_regions")
    .select("kind,page_number,x,y,width,height")
    .eq("exam_id", examId)
    .in("kind", ["name", "student_id"])
    .order("id");
  if (error) throw new Error("Could not load identity regions: " + error.message);
  return data ?? [];
}

// Region page numbers are one-based positions in this scan, not batch-wide page_index values.
export function identityViews(regions: IdentityRegion[], fullPage = false) {
  const name = regions.find((r) => r.kind === "name");
  const id = regions.find((r) => r.kind === "student_id");
  if (fullPage || (!name && !id)) return [{ pageNumber: name?.page_number ?? 1, region: null }];
  return [name, id].flatMap((region) => (region ? [{ pageNumber: region.page_number, region }] : []));
}

export async function loadScanPages(client: Client, scanId: number): Promise<ScanPage[]> {
  const { data, error } = await client
    .from("exam_scan_pages")
    .select("image_path,width,height")
    .eq("scanned_submission_id", scanId)
    .order("page_index");
  if (error) throw new Error("Could not read scanned pages: " + error.message);
  return data ?? [];
}

/** A short-lived URL for a page image in the exam-scans bucket, and the error if signing failed. */
export async function signScanPage(
  supabase: Client,
  imagePath: string
): Promise<{ url: string | null; error: string | null }> {
  const { data, error } = await supabase.storage.from("exam-scans").createSignedUrl(imagePath, 300);
  if (error || !data?.signedUrl) return { url: null, error: error?.message || "No signed URL was returned." };
  return { url: data.signedUrl, error: null };
}
