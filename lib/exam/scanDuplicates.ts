/**
 * Duplicate-student detection for Scan & Match (SCRUM-16). Two confirmed exams must never hold the
 * same student; the backend's enqueue_exam_finalize refuses such a batch, so this only warns the
 * reviewer early and offers to move the student.
 */
import type { ScanRow } from "./scanReview";

/** The fields findDuplicate reads from a scan. */
type DuplicateCandidate = Pick<ScanRow, "id" | "match_status" | "matched_profile_id">;

/**
 * The other confirmed scan that already holds this student, or null. A suggestion does not count (it
 * is only a guess), nor does the scan being edited, nor an unassigned student.
 */
export function findDuplicate<T extends DuplicateCandidate>(
  scans: readonly T[],
  scanId: number,
  profileId: string | null
): T | null {
  if (profileId === null) return null;
  return (
    scans.find((s) => s.id !== scanId && s.match_status === "confirmed" && s.matched_profile_id === profileId) ?? null
  );
}
