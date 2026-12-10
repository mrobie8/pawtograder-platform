/**
 * Scan & Match redesign: review categories, review progress and finalization eligibility
 * (lib/exam/scanReview.ts). Each describe block names the requirement it covers.
 *
 * Confidence is a reason code, not a score (1 = SIS id and name agree, 0.9 = SIS id only, 0.6 = name
 * only, 0.5 = both read but disagree, 0 = nothing read). It is never displayed, and only a
 * suggestion stored at 1 can be Confident.
 */
import {
  buildCategorizeContext,
  categorize,
  confidentScans,
  countByCategory,
  eligibleForSubmission,
  needsAcknowledgment,
  reviewProgress,
  toReviewView,
  type ScanRow
} from "@/lib/exam/scanReview";

const ctx = buildCategorizeContext([
  { profile_id: "ada", name: "Ada Lovelace" },
  { profile_id: "alice-1", name: "Alice Smith" },
  { profile_id: "alice-2", name: "Alice Smith" },
  { profile_id: "no-name", name: null }
]);

function scan(overrides: Partial<ScanRow> = {}): ScanRow {
  return {
    id: 1,
    exam_id: 10,
    exam_index: 0,
    detected_name: "Ada Lovelace",
    detected_sis_id: "001234",
    matched_profile_id: "ada",
    match_confidence: 1,
    match_status: "suggested",
    submission_id: null,
    finalized_at: null,
    ...overrides
  };
}

describe("review categories (I1)", () => {
  it("puts a scan with no suggested or confirmed student in Needs Attention", () => {
    expect(categorize(scan({ match_status: "unmatched", matched_profile_id: null, match_confidence: 0 }), ctx)).toBe(
      "needs_attention"
    );
  });

  it("puts a suggestion whose SIS id and name agree, naming one roster student, in Confident", () => {
    expect(categorize(scan(), ctx)).toBe("confident");
  });

  it("compares names the way the confirm check does: word order, case and punctuation do not matter", () => {
    expect(categorize(scan({ detected_name: "LOVELACE, ada" }), ctx)).toBe("confident");
  });

  it.each([0.9, 0.6, 0.5, 0, null])(
    "puts an agreeing-name suggestion stored at confidence %p in Needs Attention",
    (match_confidence) => {
      expect(categorize(scan({ match_confidence }), ctx)).toBe("needs_attention");
    }
  );

  it("puts a suggestion in Needs Attention when the scanned name is not the suggested student's", () => {
    expect(categorize(scan({ detected_name: "Ada Byron" }), ctx)).toBe("needs_attention");
  });

  it("puts a suggestion in Needs Attention when no name was read", () => {
    expect(categorize(scan({ detected_name: null }), ctx)).toBe("needs_attention");
  });

  it("puts a suggestion in Needs Attention when two roster students share the name", () => {
    expect(categorize(scan({ detected_name: "Alice Smith", matched_profile_id: "alice-1" }), ctx)).toBe(
      "needs_attention"
    );
  });

  it("puts a suggestion in Needs Attention when the student is not on the roster or has no name", () => {
    expect(categorize(scan({ matched_profile_id: "someone-else" }), ctx)).toBe("needs_attention");
    expect(categorize(scan({ matched_profile_id: "no-name" }), ctx)).toBe("needs_attention");
  });

  it("puts a confirmed scan in Validated, whatever its name or confidence", () => {
    expect(
      categorize(scan({ match_status: "confirmed", detected_name: "Someone Else", match_confidence: null }), ctx)
    ).toBe("validated");
  });

  it("puts a skipped (flagged) scan in Flagged, even when a student is still set", () => {
    expect(categorize(scan({ match_status: "skipped" }), ctx)).toBe("flagged");
  });

  it("puts a scan with a submission in Created, ahead of its confirmed status", () => {
    expect(categorize(scan({ match_status: "confirmed", submission_id: 99 }), ctx)).toBe("created");
  });
});

describe("category counts for the filter (I1)", () => {
  it("counts each category and lists every category, at 0 when it has no scans", () => {
    const rows = [
      scan({ id: 1 }),
      scan({ id: 2, match_confidence: 0.9 }),
      scan({ id: 3, match_status: "confirmed" }),
      scan({ id: 4, match_status: "confirmed" })
    ].map((s) => toReviewView(s, ctx));
    expect(countByCategory(rows)).toEqual({
      needs_attention: 1,
      confident: 1,
      validated: 2,
      flagged: 0,
      created: 0
    });
  });

  it("counts nothing in an empty batch", () => {
    expect(Object.values(countByCategory([]))).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("review progress (I7, I3)", () => {
  it("counts Validated, Flagged and Created scans as reviewed out of the batch total", () => {
    const scans = [
      scan({ id: 1, match_status: "confirmed" }),
      scan({ id: 2, match_status: "skipped" }),
      scan({ id: 3, match_status: "confirmed", submission_id: 99, finalized_at: "2026-12-10T00:00:00Z" }),
      scan({ id: 4 }),
      scan({ id: 5, match_status: "unmatched", matched_profile_id: null }),
      scan({ id: 6, match_confidence: 0.5 })
    ];
    expect(reviewProgress(scans)).toEqual({ reviewed: 3, total: 6 });
  });

  it("reports 0 of N for a freshly processed batch", () => {
    const scans = [scan({ id: 1 }), scan({ id: 2, match_status: "unmatched", matched_profile_id: null })];
    expect(reviewProgress(scans)).toEqual({ reviewed: 0, total: 2 });
  });

  it("reports 0 of 0 for an empty batch", () => {
    expect(reviewProgress([])).toEqual({ reviewed: 0, total: 0 });
  });

  it("goes up by one when a scan is confirmed or flagged", () => {
    const before = [scan({ id: 1 }), scan({ id: 2 })];
    expect(reviewProgress(before)).toEqual({ reviewed: 0, total: 2 });
    const confirmed = [scan({ id: 1, match_status: "confirmed" }), scan({ id: 2 })];
    expect(reviewProgress(confirmed)).toEqual({ reviewed: 1, total: 2 });
    const flaggedToo = [scan({ id: 1, match_status: "confirmed" }), scan({ id: 2, match_status: "skipped" })];
    expect(reviewProgress(flaggedToo)).toEqual({ reviewed: 2, total: 2 });
  });
});

describe("Confirm all candidates (SCRUM-17)", () => {
  it("offers a suggestion stored at 1 whose name names one roster student", () => {
    expect(confidentScans([scan()], ctx).map((s) => s.id)).toEqual([1]);
  });

  it.each([0.9, 0.6, 0.5, 0, null])("never offers a suggestion stored at %p", (match_confidence) => {
    expect(confidentScans([scan({ match_confidence })], ctx)).toEqual([]);
  });

  it("never offers a suggestion whose name disagrees, is missing, or is shared, even stored at 1", () => {
    const rows = [
      scan({ id: 1, detected_name: "Ada Byron" }),
      scan({ id: 2, detected_name: null }),
      scan({ id: 3, detected_name: "Alice Smith", matched_profile_id: "alice-1" })
    ];
    expect(confidentScans(rows, ctx)).toEqual([]);
  });

  it("never offers a scan that is unmatched, confirmed, skipped or created", () => {
    const rows = [
      scan({ id: 1, match_status: "unmatched", matched_profile_id: null }),
      scan({ id: 2, match_status: "confirmed" }),
      scan({ id: 3, match_status: "skipped" }),
      scan({ id: 4, match_status: "suggested", submission_id: 7 })
    ];
    expect(confidentScans(rows, ctx)).toEqual([]);
  });

  it("is exactly the Confident category, in exam order", () => {
    const rows = [
      scan({ id: 1 }),
      scan({ id: 2, exam_index: 1, match_confidence: 0.9 }),
      scan({ id: 3, exam_index: 2 })
    ];
    const confident = rows.filter((r) => categorize(r, ctx) === "confident").map((r) => r.id);
    expect(confidentScans(rows, ctx).map((s) => s.id)).toEqual(confident);
    expect(confident).toEqual([1, 3]);
  });
});

describe("Confirm anyway acknowledgment (#1265)", () => {
  it("is not needed when the scanned name names the one roster student with that name", () => {
    expect(needsAcknowledgment(scan({ detected_name: "lovelace ada" }), ctx)).toBe(false);
  });

  it("is needed when the names differ, no name was read, or two roster students share the name", () => {
    expect(needsAcknowledgment(scan({ detected_name: "Ada Byron" }), ctx)).toBe(true);
    expect(needsAcknowledgment(scan({ detected_name: null }), ctx)).toBe(true);
    expect(needsAcknowledgment(scan({ detected_name: "Alice Smith", matched_profile_id: "alice-1" }), ctx)).toBe(true);
  });

  it("is needed for every scan that is not Confident only because of its name, so bulk confirm never skips it", () => {
    for (const detected_name of ["Ada Byron", null]) {
      const row = scan({ detected_name });
      expect(needsAcknowledgment(row, ctx)).toBe(true);
      expect(categorize(row, ctx)).toBe("needs_attention");
    }
  });
});

describe("match confidence is not displayed (D4, changed by the client)", () => {
  it("leaves the confidence out of the row the screen displays, at every stored value", () => {
    for (const match_confidence of [1, 0.9, 0.6, 0.5, 0, null]) {
      const view = toReviewView(scan({ match_confidence }), ctx);
      expect(Object.keys(view).filter((key) => /confidence/i.test(key))).toEqual([]);
    }
  });

  it("keeps every other stored field and adds the category", () => {
    const row = scan();
    const { match_confidence: _confidence, ...shown } = row;
    expect(toReviewView(row, ctx)).toEqual({ ...shown, category: "confident" });
  });
});

describe("finalization eligibility (F10, F14)", () => {
  it("includes confirmed scans that are not finalized yet", () => {
    const confirmed = scan({ id: 1, match_status: "confirmed" });
    expect(eligibleForSubmission([confirmed])).toEqual([confirmed]);
  });

  it("includes a confirmed scan whose submission exists but whose finalize did not finish", () => {
    const unfinished = scan({ id: 1, match_status: "confirmed", submission_id: 99, finalized_at: null });
    expect(eligibleForSubmission([unfinished])).toEqual([unfinished]);
  });

  it("excludes finalized, flagged, suggested and unmatched scans", () => {
    const scans = [
      scan({ id: 1, match_status: "confirmed", submission_id: 99, finalized_at: "2026-12-10T00:00:00Z" }),
      scan({ id: 2, match_status: "skipped" }),
      scan({ id: 3 }),
      scan({ id: 4, match_status: "unmatched", matched_profile_id: null })
    ];
    expect(eligibleForSubmission(scans)).toEqual([]);
  });
});
