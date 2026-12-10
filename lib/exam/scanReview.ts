/**
 * The Scan & Match review model: which review category each scanned exam is in, how many exams have
 * been reviewed, and which exams finalize would turn into submissions. Pure functions over the rows
 * exam_scanned_submissions already holds, so the categories are calculated and never stored.
 *
 * Confidence is not shown to staff. exam_scanned_submissions.match_confidence holds one of five
 * reason codes the worker writes, not a score: 1 = the SIS id and the name both read and agree,
 * 0.9 = only the SIS id read, 0.6 = only the name read, 0.5 = both read and disagree, 0 = nothing
 * read. It is read in one place, the Confident check below, and nothing here returns it for display.
 */
import { namesEquivalent, normalizeName } from "./nameAgreement";

/** One exam_scanned_submissions row, as the Scan & Match page loads it. */
export type ScanRow = {
  id: number;
  exam_id: number;
  exam_index: number;
  detected_name: string | null;
  detected_sis_id: string | null;
  matched_profile_id: string | null;
  match_confidence: number | null;
  /** unmatched, suggested, confirmed or skipped (the column's check constraint). */
  match_status: string;
  submission_id: number | null;
  finalized_at: string | null;
};

/** A student on the course roster, as the Scan & Match page loads it. */
export type RosterStudent = {
  profile_id: string;
  name: string | null;
  sortable_name: string | null;
  email: string | null;
};

/**
 * created: a submission exists, so the match is locked (the database refuses to change it).
 * validated: confirmed by staff. flagged: skipped by staff. confident: a suggestion that may be
 * confirmed in bulk. needs_attention: everything else.
 */
export type ScanCategory = "needs_attention" | "confident" | "validated" | "flagged" | "created";

/** Every category, in the order the review screen lists them: what needs work first. */
export const SCAN_CATEGORIES: readonly ScanCategory[] = [
  "needs_attention",
  "confident",
  "validated",
  "flagged",
  "created"
];

/** What categorize needs to know about the roster. Build it once per roster load. */
export type CategorizeContext = {
  /** The roster name of a student, or null when the student is not on the roster. */
  rosterName(profileId: string | null): string | null;
  /** True when more than one roster student has this name, compared the way namesEquivalent compares. */
  nameIsShared(name: string | null): boolean;
};

/** The reason code for "the SIS id and the name both read, and they agree". */
const ID_AND_NAME_AGREE = 1;

export function buildCategorizeContext(
  roster: readonly { profile_id: string; name: string | null }[]
): CategorizeContext {
  const names = new Map<string, string | null>();
  const nameCounts = new Map<string, number>();
  for (const student of roster) {
    names.set(student.profile_id, student.name);
    const key = normalizeName(student.name).join(" ");
    if (key) nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  return {
    rosterName: (profileId) => (profileId === null ? null : (names.get(profileId) ?? null)),
    nameIsShared: (name) => {
      const key = normalizeName(name).join(" ");
      return key !== "" && (nameCounts.get(key) ?? 0) > 1;
    }
  };
}

/** The categories that need no roster to decide: a staff decision or a created submission. */
function decidedCategory(scan: ScanRow): "created" | "validated" | "flagged" | null {
  // Checked first: a created row is also confirmed, but it can no longer be re-matched.
  if (scan.submission_id != null) return "created";
  if (scan.match_status === "confirmed") return "validated";
  if (scan.match_status === "skipped") return "flagged";
  return null;
}

/**
 * Whether confirming this scan's student needs a deliberate "Confirm anyway" (#1265): the name read
 * off the paper is not the student's roster name, or two roster students share that name, so the
 * name says nothing about which of them wrote the exam.
 */
export function needsAcknowledgment(
  scan: Pick<ScanRow, "detected_name" | "matched_profile_id">,
  ctx: CategorizeContext
): boolean {
  const student = ctx.rosterName(scan.matched_profile_id);
  return !namesEquivalent(scan.detected_name, student) || ctx.nameIsShared(student);
}

/**
 * A suggestion is Confident when it would confirm without an acknowledgment and the worker read the
 * SIS id and the name and they agreed. The reason code keeps a row where the SIS id and the name
 * disagree (0.5) out of bulk confirmation.
 */
function isConfident(scan: ScanRow, ctx: CategorizeContext): boolean {
  if (scan.match_status !== "suggested" || scan.matched_profile_id === null) return false;
  if (scan.match_confidence !== ID_AND_NAME_AGREE) return false;
  return !needsAcknowledgment(scan, ctx);
}

export function categorize(scan: ScanRow, ctx: CategorizeContext): ScanCategory {
  return decidedCategory(scan) ?? (isConfident(scan, ctx) ? "confident" : "needs_attention");
}

/** A scan with a student picked, as bulk confirmation needs it. */
export type ConfidentScan = ScanRow & { matched_profile_id: string };

/**
 * The scans "Confirm all" offers (SCRUM-17): exactly the Confident category, in exam order. A row
 * that needs a "Confirm anyway" acknowledgment, or whose SIS id and name did not both read and agree,
 * is never in it.
 */
export function confidentScans(scans: readonly ScanRow[], ctx: CategorizeContext): ConfidentScan[] {
  return scans.filter((scan): scan is ConfidentScan => decidedCategory(scan) === null && isConfident(scan, ctx));
}

/** Reviewed exams (Validated, Flagged and Created) out of every exam in the batch. */
export function reviewProgress(scans: readonly ScanRow[]): { reviewed: number; total: number } {
  return {
    reviewed: scans.filter((scan) => decidedCategory(scan) !== null).length,
    total: scans.length
  };
}

/**
 * The exams enqueue_exam_finalize would turn into submissions: confirmed and not yet finalized.
 * Keyed on finalized_at, not submission_id, so a confirmed exam whose finalize created the submission
 * but then gave up still counts and can be finished. Flagged (skipped) exams are never included.
 */
export function eligibleForSubmission(scans: readonly ScanRow[]): ScanRow[] {
  return scans.filter((scan) => scan.match_status === "confirmed" && scan.finalized_at == null);
}

/** A row as the review screen displays it: the stored fields without the confidence, plus its category. */
export type ScanReviewView = Omit<ScanRow, "match_confidence"> & { category: ScanCategory };

export function toReviewView(scan: ScanRow, ctx: CategorizeContext): ScanReviewView {
  const { match_confidence: _confidence, ...shown } = scan;
  return { ...shown, category: categorize(scan, ctx) };
}

/** How many rows are in each category. Every category is present, with 0 when it has no rows. */
export function countByCategory(rows: readonly { category: ScanCategory }[]): Record<ScanCategory, number> {
  const counts = Object.fromEntries(SCAN_CATEGORIES.map((c) => [c, 0])) as Record<ScanCategory, number>;
  for (const row of rows) counts[row.category]++;
  return counts;
}
