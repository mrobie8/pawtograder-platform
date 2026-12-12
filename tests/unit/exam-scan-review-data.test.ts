/**
 * Scan & Match redesign: the data-access layer (lib/exam/scanReviewData.ts), against a fake Supabase
 * client that records every query call. Pins down the conditions each write carries so a stale screen
 * cannot overwrite another grader's decision (#1265, #1270), and how results and errors come back.
 */
import type { ScanRow } from "@/lib/exam/scanReview";
import {
  confirmConfidentScans,
  confirmMatch,
  enqueueFinalize,
  identityViews,
  loadScanPages,
  loadIdentityRegions,
  loadRoster,
  loadScans,
  setMatch,
  signScanPage,
  skipScan,
  unflagScan
} from "@/lib/exam/scanReviewData";
import type { Database } from "@/utils/supabase/SupabaseTypes";
import type { SupabaseClient } from "@supabase/supabase-js";

type Op = [string, ...unknown[]];
type Result = { data?: unknown; error?: { message: string } | null };

/** A fake client: each from(table) records its calls and resolves to results[table]. */
function fakeClient(results: Record<string, Result>, rpcResult: Result = { data: 0, error: null }) {
  const queries: { table: string; ops: Op[] }[] = [];
  const client = {
    from(table: string) {
      const ops: Op[] = [];
      queries.push({ table, ops });
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "is", "or", "order", "update", "limit", "maybeSingle"])
        chain[method] = (...args: unknown[]) => {
          ops.push([method, ...args]);
          return chain;
        };
      chain.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null, ...results[table] }).then(resolve, reject);
      return chain;
    },
    rpc: jest.fn(async () => ({ data: null, error: null, ...rpcResult })),
    storage: {
      from: jest.fn(() => ({
        createSignedUrl: jest.fn(async () => results.storage ?? { data: { signedUrl: "https://signed" }, error: null })
      }))
    }
  };
  return { client: client as unknown as SupabaseClient<Database>, queries, rpc: client.rpc };
}

function row(overrides: Partial<ScanRow> = {}): ScanRow {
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

describe("loading (D1)", () => {
  it("loads the batch's scans in exam order", async () => {
    const rows = [row({ id: 1 }), row({ id: 2, exam_index: 1 })];
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: rows } });
    expect(await loadScans(client, 5)).toEqual({ data: rows, error: null });
    expect(queries[0].table).toBe("exam_scanned_submissions");
    expect(queries[0].ops).toEqual(
      expect.arrayContaining([
        ["eq", "batch_id", 5],
        ["order", "exam_index"]
      ])
    );
  });

  it("returns the error message instead of rows when the load fails", async () => {
    const { client } = fakeClient({ exam_scanned_submissions: { error: { message: "timeout" } } });
    expect(await loadScans(client, 5)).toEqual({ data: null, error: "timeout" });
  });

  it("loads the course's students with their name and email, dropping rows without a profile", async () => {
    const { client, queries } = fakeClient({
      user_roles: {
        data: [
          {
            private_profile_id: "ada",
            profiles: { name: "Ada Lovelace", sortable_name: "Lovelace, Ada" },
            users: { email: "ada@example.edu" }
          },
          { private_profile_id: "bob", profiles: null, users: null },
          { private_profile_id: null, profiles: { name: "No Profile" }, users: null }
        ]
      }
    });
    expect(await loadRoster(client, 7)).toEqual({
      data: [
        { profile_id: "ada", name: "Ada Lovelace", sortable_name: "Lovelace, Ada", email: "ada@example.edu" },
        { profile_id: "bob", name: null, sortable_name: null, email: null }
      ],
      error: null
    });
    expect(queries[0].ops).toEqual(
      expect.arrayContaining([
        ["eq", "class_id", 7],
        ["eq", "role", "student"]
      ])
    );
  });

  it("returns the error message when the roster load fails", async () => {
    const { client } = fakeClient({ user_roles: { error: { message: "roster timeout" } } });
    expect(await loadRoster(client, 7)).toEqual({ data: null, error: "roster timeout" });
  });
});

describe("guarded writes (D2)", () => {
  it("picks a student only over the match that was shown, and clears the stored confidence", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    expect(await setMatch(client, row(), "bob")).toEqual({ applied: true, error: null });
    expect(queries[0].ops).toEqual([
      ["update", { matched_profile_id: "bob", match_status: "suggested", match_confidence: null }],
      ["eq", "id", 1],
      ["eq", "match_status", "suggested"],
      ["eq", "matched_profile_id", "ada"],
      ["select", "id"]
    ]);
  });

  it("clearing a pick makes the scan unmatched, and an unmatched row is guarded with is null", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    await setMatch(client, row({ match_status: "unmatched", matched_profile_id: null }), null);
    expect(queries[0].ops).toEqual(
      expect.arrayContaining([
        ["update", { matched_profile_id: null, match_status: "unmatched", match_confidence: null }],
        ["is", "matched_profile_id", null]
      ])
    );
  });

  it("confirms only the student, name, SIS id and status that were shown, accepting an earlier confirm", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    expect(await confirmMatch(client, { ...row(), matched_profile_id: "ada" })).toEqual({
      applied: true,
      error: null
    });
    expect(queries[0].ops).toEqual([
      ["update", { match_status: "confirmed" }],
      ["eq", "id", 1],
      ["in", "match_status", ["suggested", "confirmed"]],
      ["eq", "matched_profile_id", "ada"],
      ["eq", "detected_name", "Ada Lovelace"],
      ["eq", "detected_sis_id", "001234"],
      ["select", "id"]
    ]);
  });

  it("guards a confirm on a missing name or SIS id with is null", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    await confirmMatch(client, { ...row({ detected_name: null, detected_sis_id: null }), matched_profile_id: "ada" });
    expect(queries[0].ops).toEqual(
      expect.arrayContaining([
        ["is", "detected_name", null],
        ["is", "detected_sis_id", null]
      ])
    );
  });

  it("skips only the scan as it was shown", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    expect(await skipScan(client, row())).toEqual({ applied: true, error: null });
    expect(queries[0].ops).toEqual([
      ["update", { match_status: "skipped" }],
      ["eq", "id", 1],
      ["eq", "match_status", "suggested"],
      ["eq", "matched_profile_id", "ada"],
      ["select", "id"]
    ]);
  });

  it("unflags a flagged scan with a student back to suggested, guarded on skipped, no submission and shown student (SCRUM-15)", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    expect(await unflagScan(client, row({ match_status: "skipped", matched_profile_id: "ada" }))).toEqual({
      applied: true,
      error: null
    });
    expect(queries[0].ops).toEqual([
      ["update", { match_status: "suggested" }],
      ["eq", "id", 1],
      ["eq", "match_status", "skipped"],
      ["is", "submission_id", null],
      ["eq", "matched_profile_id", "ada"],
      ["select", "id"]
    ]);
  });

  it("unflags a flagged scan with no student back to unmatched, guarded with is null (SCRUM-15)", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }] } });
    expect(await unflagScan(client, row({ match_status: "skipped", matched_profile_id: null }))).toEqual({
      applied: true,
      error: null
    });
    expect(queries[0].ops).toEqual([
      ["update", { match_status: "unmatched" }],
      ["eq", "id", 1],
      ["eq", "match_status", "skipped"],
      ["is", "submission_id", null],
      ["is", "matched_profile_id", null],
      ["select", "id"]
    ]);
  });

  it.each([
    ["setMatch", (c: SupabaseClient<Database>) => setMatch(c, row(), "bob")],
    ["confirmMatch", (c: SupabaseClient<Database>) => confirmMatch(c, { ...row(), matched_profile_id: "ada" })],
    ["skipScan", (c: SupabaseClient<Database>) => skipScan(c, row())],
    ["unflagScan", (c: SupabaseClient<Database>) => unflagScan(c, row({ match_status: "skipped" }))]
  ])("%s reports a write that matched no row as not applied", async (_name, write) => {
    const { client } = fakeClient({ exam_scanned_submissions: { data: [] } });
    expect(await write(client)).toEqual({ applied: false, error: null });
  });

  it.each([
    ["setMatch", (c: SupabaseClient<Database>) => setMatch(c, row(), "bob")],
    ["confirmMatch", (c: SupabaseClient<Database>) => confirmMatch(c, { ...row(), matched_profile_id: "ada" })],
    ["skipScan", (c: SupabaseClient<Database>) => skipScan(c, row())],
    ["unflagScan", (c: SupabaseClient<Database>) => unflagScan(c, row({ match_status: "skipped" }))]
  ])("%s returns the error message when the write fails", async (_name, write) => {
    const { client } = fakeClient({ exam_scanned_submissions: { error: { message: "frozen" } } });
    expect(await write(client)).toEqual({ applied: false, error: "frozen" });
  });
});

describe("Confirm all: one guarded bulk update (SCRUM-17)", () => {
  const rows = [
    { ...row({ id: 1 }), matched_profile_id: "ada" },
    { ...row({ id: 2, exam_index: 1 }), matched_profile_id: "bob" }
  ];

  it("confirms every spot-checked row in a single update, only as each was shown", async () => {
    const { client, queries } = fakeClient({ exam_scanned_submissions: { data: [{ id: 1 }, { id: 2 }] } });
    expect(await confirmConfidentScans(client, rows)).toEqual({ confirmed: 2, error: null });
    expect(queries).toHaveLength(1);
    expect(queries[0].ops).toEqual([
      ["update", { match_status: "confirmed" }],
      ["in", "id", [1, 2]],
      ["eq", "match_status", "suggested"],
      ["eq", "match_confidence", 1],
      ["or", "and(id.eq.1,matched_profile_id.eq.ada),and(id.eq.2,matched_profile_id.eq.bob)"],
      ["select", "id"]
    ]);
  });

  it("reports how many rows it confirmed when some changed after the spot-check opened", async () => {
    const { client } = fakeClient({ exam_scanned_submissions: { data: [{ id: 2 }] } });
    expect(await confirmConfidentScans(client, rows)).toEqual({ confirmed: 1, error: null });
  });

  it("sends nothing when there is nothing to confirm", async () => {
    const { client, queries } = fakeClient({});
    expect(await confirmConfidentScans(client, [])).toEqual({ confirmed: 0, error: null });
    expect(queries).toHaveLength(0);
  });

  it("returns the error message when the update fails", async () => {
    const { client } = fakeClient({ exam_scanned_submissions: { error: { message: "batch is finalizing" } } });
    expect(await confirmConfidentScans(client, rows)).toEqual({ confirmed: 0, error: "batch is finalizing" });
  });
});

describe("finalize (C3)", () => {
  it("calls the existing enqueue_exam_finalize RPC and returns how many were queued", async () => {
    const { client, rpc } = fakeClient({}, { data: 3, error: null });
    expect(await enqueueFinalize(client, 5)).toBe(3);
    expect(rpc).toHaveBeenCalledWith("enqueue_exam_finalize", { p_batch_id: 5 });
  });

  it("throws the database's refusal", async () => {
    const refusal = { message: "more than one confirmed exam for the same student" };
    const { client } = fakeClient({}, { data: null, error: refusal });
    await expect(enqueueFinalize(client, 5)).rejects.toBe(refusal);
  });
});

describe("scan page (D5)", () => {
  const name = { kind: "name", page_number: 2, x: 0.2, y: 0.1, width: 0.4, height: 0.1 };
  const id = { ...name, kind: "student_id", page_number: 1 };
  it("uses each identity region's own page and previews the name page", () => {
    expect(identityViews([id, name])).toEqual([
      { pageNumber: 2, region: name },
      { pageNumber: 1, region: id }
    ]);
    expect(identityViews([id, name], true)).toEqual([{ pageNumber: 2, region: null }]);
    expect(identityViews([id])).toEqual([{ pageNumber: 1, region: id }]);
  });
  it("falls back to the entire first page only without identity regions", () => {
    expect(identityViews([{ ...name, kind: "answer" }])).toEqual([{ pageNumber: 1, region: null }]);
    expect(identityViews([])).toEqual([{ pageNumber: 1, region: null }]);
  });
  it("loads identity fields for the exam and orders scan pages by page_index", async () => {
    const pages = [{ image_path: "p1.png" }, { image_path: "p2.png" }];
    const { client, queries } = fakeClient({
      exam_question_regions: { data: [name] },
      exam_scan_pages: { data: pages }
    });
    expect(await loadIdentityRegions(client, 5)).toEqual([name]);
    const ordered = await loadScanPages(client, 7);
    expect(ordered[identityViews([name], true)[0].pageNumber - 1].image_path).toBe("p2.png");
    expect(queries[0].ops).toEqual(
      expect.arrayContaining([
        ["eq", "exam_id", 5],
        ["in", "kind", ["name", "student_id"]]
      ])
    );
    expect(queries[1].ops).toContainEqual(["order", "page_index"]);
  });
  it("does not treat query errors as absent identity fields", async () => {
    const { client } = fakeClient({
      exam_question_regions: { error: { message: "regions down" } },
      exam_scan_pages: { error: { message: "pages down" } }
    });
    await expect(loadIdentityRegions(client, 5)).rejects.toThrow("regions down");
    await expect(loadScanPages(client, 7)).rejects.toThrow("pages down");
  });

  it("signs the page in the exam-scans bucket, or returns the signing error", async () => {
    const ok = fakeClient({});
    expect(await signScanPage(ok.client, "p1.png")).toEqual({ url: "https://signed", error: null });
    const failed = fakeClient({ storage: { data: null, error: { message: "not found" } } });
    expect(await signScanPage(failed.client, "p1.png")).toEqual({ url: null, error: "not found" });
  });
});
