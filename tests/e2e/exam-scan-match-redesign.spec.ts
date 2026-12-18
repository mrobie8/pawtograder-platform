import { expect, test, type Page } from "@playwright/test";
import { addDays } from "date-fns";
import { batchStatus, processToReview, runExamWorker, seedUploadedBatch } from "./examScanFixture";
import { createClass, createUserInClass, insertAssignment, loginAsUser, supabase } from "./TestingUtils";

/**
 * End-to-end tests for the Scan & Match redesign. Each test maps to a requirement in the project
 * report (docs/exam-grader/FinalSpecs.md, Part 4). Seed data with the helpers in
 * ./examScanFixture.ts (seedUploadedBatch, processToReview) and sign in with ./TestingUtils.ts.
 */
/** Exam #n's row in the review table, found by its exam cell (every row's picker lists every name). */
function examRow(page: Page, n: number) {
  return page
    .locator("tr")
    .filter({ visible: true })
    .filter({ has: page.getByRole("cell", { name: `#${n}`, exact: true }) });
}

/** Chooses a student in exam #n's picker by typing part of the name and pressing Enter. */
async function pickStudent(page: Page, n: number, name: string) {
  const picker = page.getByLabel(`Student for exam #${n}`, { exact: true }).filter({ visible: true });
  await picker.click();
  // The picker opens a list with its search box focused (SCRUM-14).
  const search = page.getByLabel("Search students");
  await search.pressSequentially(name.slice(0, 4));
  await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  await search.press("Enter");
}

/** Seeds the default batch plus Carol King, signs in as the instructor and waits for the roster to load. */
async function openWithCarol(page: Page, label: string) {
  const seeded = await seedUploadedBatch(label, { extraStudents: ["Carol King"] });
  await processToReview(seeded.batchId);
  await loginAsUser(page, seeded.instructor, seeded.course);
  await page.goto(`/course/${seeded.course.id}/manage/assignments/${seeded.assignment.id}/exam/scans`);
  await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });
  return { ...seeded, carol: seeded.extras[0] };
}

/** Opens exam #n's roster picker and returns its search box. */
async function openPicker(page: Page, n: number) {
  await page.getByLabel(`Student for exam #${n}`, { exact: true }).filter({ visible: true }).click();
  return page.getByLabel("Search students");
}

function summaryRegion(page: Page) {
  return page.getByRole("region", { name: "Review summary" }).filter({ visible: true });
}

function summaryRow(page: Page, n: number) {
  return summaryRegion(page)
    .locator("tr")
    .filter({ has: page.getByRole("cell", { name: `#${n}`, exact: true }) });
}

function finalizeDialog(page: Page) {
  return page.getByRole("alertdialog", { name: "Creating submissions" });
}

/**
 * A batch with a scan in each category the worker and staff can produce here, as the worker leaves it
 * and then as staff decide it:
 * #1 Alice, SIS id and name agree: Confident. #2 Bob, same, then confirmed: Validated.
 * #3 a sheet nobody on the roster wrote: Needs Attention. #4 another such sheet, then skipped: Flagged.
 * Created needs a real submission; the finalize test in exam-scan-review-ui.spec.ts covers it.
 */
async function seedOneOfEachCategory(label: string) {
  const seeded = await seedUploadedBatch(label, {
    sheets: [
      { sis: "alice", name: "Alice_Smith" },
      { sis: "bob", name: "Bob_Jones" },
      { sis: "unknown", name: "Nobody_Here" },
      { sis: "unknown", name: "Smudged_Sheet" }
    ]
  });
  await processToReview(seeded.batchId);
  const decide = async (examIndex: number, match_status: string) => {
    const { error } = await supabase
      .from("exam_scanned_submissions")
      .update({ match_status })
      .eq("batch_id", seeded.batchId)
      .eq("exam_index", examIndex);
    expect(error).toBeNull();
  };
  await decide(1, "confirmed");
  await decide(3, "skipped");
  return seeded;
}

async function openScanMatch(page: Page, label: string) {
  const seeded = await seedOneOfEachCategory(label);
  await loginAsUser(page, seeded.instructor, seeded.course);
  await page.goto(`/course/${seeded.course.id}/manage/assignments/${seeded.assignment.id}/exam/scans`);
  // The roster loads after the rows; until it does, no suggestion can be Confident.
  await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });
  return seeded;
}

test.describe("Scan & Match redesign: display and selection", () => {
  test("F1: lists the exam's scan batches with their statuses", async ({ page }) => {
    test.setTimeout(150_000);
    const { course, instructor, assignment, examId, batchId: uploadedId } = await seedUploadedBatch("redesign F1");

    const insertBatch = async (row: {
      status: string;
      total_pages: number;
      pages_per_exam: number;
      error?: string | null;
    }) => {
      const { data, error } = await supabase
        .from("exam_scan_batches")
        .insert({ class_id: course.id, exam_id: examId, ...row })
        .select("id")
        .single();
      expect(error).toBeNull();
      return data!.id;
    };

    const reviewId = await insertBatch({ status: "review", total_pages: 4, pages_per_exam: 2 });
    const completedId = await insertBatch({ status: "completed", total_pages: 6, pages_per_exam: 2 });
    const errorId = await insertBatch({
      status: "error",
      total_pages: 2,
      pages_per_exam: 1,
      error: "OCR service timed out"
    });

    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);

    const batchCard = (id: number) =>
      page
        .getByRole("heading", { name: `Batch #${id}`, exact: true })
        .filter({ visible: true })
        .locator("../../..");

    await expect(batchCard(uploadedId)).toContainText("Uploaded");
    await expect(batchCard(uploadedId)).toContainText("3 pages");
    await expect(batchCard(uploadedId).getByRole("button", { name: "Process (OCR + match)" })).toBeVisible();

    await expect(batchCard(reviewId)).toContainText("Needs review");
    await expect(batchCard(reviewId)).toContainText("4 pages");
    await expect(batchCard(reviewId).getByRole("button", { name: "Process (OCR + match)" })).toHaveCount(0);

    await expect(batchCard(completedId)).toContainText("Submissions created");
    await expect(batchCard(completedId)).toContainText("6 pages");

    await expect(batchCard(errorId)).toContainText("Failed");
    await expect(batchCard(errorId)).toContainText("OCR service timed out");
    await expect(batchCard(errorId).getByRole("button", { name: "Retry processing" })).toBeVisible();

    // Empty state: an exam with a template but no uploaded scan batches yet.
    const emptyAssignment = await insertAssignment({
      class_id: course.id,
      name: "Empty Scan Exam",
      assignment_type: "exam",
      due_date: addDays(new Date(), 7).toISOString()
    });
    const { error: emptyExamErr } = await supabase.rpc("exam_create", {
      p_assignment_id: emptyAssignment.id,
      p_source_type: "pdf",
      p_num_pages: 1
    });
    expect(emptyExamErr).toBeNull();

    await page.goto(`/course/${course.id}/manage/assignments/${emptyAssignment.id}/exam/scans`);
    await expect(page.getByText("No scan batches yet.").filter({ visible: true })).toBeVisible();
  });

  // D4 changed in SCRUM-5: staff never see the confidence, so F2 checks that none is shown.
  test("F2: shows each scan's detected student and match, and no confidence", async ({ page }) => {
    test.setTimeout(150_000);
    await openScanMatch(page, "redesign F2");
    await expect(examRow(page, 1)).toContainText("Alice Smith");
    await expect(examRow(page, 1).getByLabel("Student for exam #1", { exact: true })).toBeVisible();
    await expect(examRow(page, 3)).toContainText("Nobody Here");
    const table = page
      .locator("table")
      .filter({ visible: true })
      .filter({ has: page.getByText("#1", { exact: true }) });
    await expect(table).not.toContainText("%");
    await expect(table).not.toContainText(/confidence|SIS matched/i);
  });

  test("F3: selecting a scan shows its details and actions", async ({ page }) => {
    test.setTimeout(150_000);
    await openScanMatch(page, "redesign F3");
    const row = examRow(page, 3);
    await row.getByRole("cell", { name: "#3", exact: true }).click();
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(row).toContainText("Nobody Here");
    for (const name of ["View scan", "Confirm", "Flag"]) await expect(row.getByRole("button", { name })).toBeVisible();
  });

  test("I1: shows scans in Needs Attention, Confident, Validated, and Flagged categories", async ({ page }) => {
    test.setTimeout(150_000);
    await openScanMatch(page, "redesign I1");
    const expected = ["Confident", "Validated", "Needs Attention", "Flagged"];
    for (const [i, label] of expected.entries())
      await expect(examRow(page, i + 1).getByText(label, { exact: true })).toBeVisible();

    // The filter narrows the table to one category, and every button counts its scans.
    const filters = page.getByRole("group", { name: "Show exams by category" }).filter({ visible: true });
    await filters.getByRole("button", { name: "Flagged (1)" }).click();
    await expect(examRow(page, 4)).toBeVisible();
    await expect(examRow(page, 1)).toHaveCount(0);
    await filters.getByRole("button", { name: "All (4)" }).click();
    await expect(examRow(page, 1)).toBeVisible();
  });

  test("I2: highlights the selected scan", async ({ page }) => {
    test.setTimeout(150_000);
    await openScanMatch(page, "redesign I2");
    const background = (n: number) => examRow(page, n).evaluate((row) => getComputedStyle(row).backgroundColor);
    const unselected = await background(2);

    await examRow(page, 1).getByRole("cell", { name: "#1", exact: true }).click();
    await expect(examRow(page, 1)).toHaveAttribute("aria-current", "true");
    expect(await background(1)).not.toBe(unselected);

    // Selecting another scan moves the highlight; only one row is ever highlighted.
    await examRow(page, 3).getByRole("cell", { name: "#3", exact: true }).click();
    await expect(examRow(page, 3)).toHaveAttribute("aria-current", "true");
    await expect(examRow(page, 1)).not.toHaveAttribute("aria-current");
    await expect(page.locator('tr[aria-current="true"]').filter({ visible: true })).toHaveCount(1);
  });

  test("F2, D5, I6: crops, missing page, failed signing, broken image and retry", async ({ page }) => {
    test.setTimeout(150_000);
    await openScanMatch(page, "preview errors");
    const row = examRow(page, 1);
    await row.scrollIntoViewIfNeeded();
    for (const name of ["Handwritten name", "Handwritten student ID"])
      await expect(row.getByRole("img", { name })).toBeVisible();
    const pages = "**/rest/v1/exam_scan_pages*";
    const urls = "**/storage/v1/object/sign/exam-scans/**";
    await page.route(pages, (route) => route.fulfill({ json: [] }));
    await row.getByRole("button", { name: "View scan" }).click();
    const dialog = page.getByRole("dialog", { name: "Scan of exam #1" });
    const retry = dialog.getByRole("button", { name: "Retry" });
    await expect(dialog.getByRole("alert")).toContainText("missing");
    await page.unroute(pages);
    await page.route(urls, (route) => route.fulfill({ status: 403, json: { message: "Unavailable" } }));
    await retry.click();
    await expect(dialog.getByRole("alert")).toContainText("Could not sign");
    await page.unroute(urls);
    await page.route(urls, (route) => (route.request().method() === "GET" ? route.abort() : route.continue()));
    await retry.click();
    await expect(dialog.getByRole("alert")).toContainText("image did not load");
    await page.unroute(urls);
    await retry.click();
    await expect(dialog.getByRole("img", { name: "Scanned page of exam #1" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("F2: no identity regions shows a scaled first page", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId, course, assignment, instructor } = await seedUploadedBatch("no identity", {
      identityRegions: false
    });
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    const row = examRow(page, 1);
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByRole("img", { name: "First page of scan" })).toBeVisible();
    await expect(row.getByRole("img", { name: /Handwritten/ })).toHaveCount(0);
  });
});

test.describe("Scan & Match redesign: review actions", () => {
  test("F4: confirming a match moves the scan to Validated and updates the counter", async ({ page }) => {
    test.setTimeout(150_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign F4");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    const counter = page.getByRole("status").filter({ hasText: "reviewed" }).filter({ visible: true });
    await expect(counter).toContainText("0 of 3 reviewed");
    // Unmatched scan (#3) has no assigned student, so Confirm is disabled.
    await expect(examRow(page, 3).getByRole("button", { name: "Confirm" })).toBeDisabled();

    // Confirming #1 moves it to Validated, switches Confirm to Unconfirm, and increments the counter.
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(examRow(page, 1).getByRole("button", { name: "Unconfirm" })).toBeVisible();
    await expect(counter).toContainText("1 of 3 reviewed");
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);

    // Unconfirming returns it to Needs Attention (never Confident), keeps Alice assigned, and lowers the counter.
    await examRow(page, 1).getByRole("button", { name: "Unconfirm" }).click();
    await expect(examRow(page, 1).getByText("Needs Attention", { exact: true })).toBeVisible();
    await expect(examRow(page, 1)).toContainText("Alice Smith");
    await expect(examRow(page, 1).getByRole("button", { name: "Confirm" })).toBeEnabled();
    await expect(counter).toContainText("0 of 3 reviewed");
    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);

    // Confirming again puts it back in Validated.
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(counter).toContainText("1 of 3 reviewed");
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);
  });
  // Search by student ID is not covered: it is only built if the roster query can already read the ID
  // (SCRUM-14), so these check name and email.
  test("F5: roster search finds a student by name and by email", async ({ page }) => {
    test.setTimeout(150_000);
    const { carol } = await openWithCarol(page, "redesign F5");
    const search = await openPicker(page, 3);

    await search.pressSequentially("carol");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option", { name: "Carol King", exact: true })).toBeVisible();

    await search.fill(carol.email);
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option", { name: "Carol King", exact: true })).toBeVisible();

    await search.fill("nobody-by-this-name");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(page.getByText(/No students match/)).toBeVisible();
  });

  test("F6: choosing a roster student assigns them to the scan", async ({ page }) => {
    test.setTimeout(150_000);
    const { carol, batchId } = await openWithCarol(page, "redesign F6");
    await pickStudent(page, 3, "Carol King");
    await expect(examRow(page, 3)).toContainText("Carol King");

    // The choice is saved, not just shown: exam #3 is the third scan (exam_index 2).
    await expect
      .poll(async () => {
        const { data } = await supabase
          .from("exam_scanned_submissions")
          .select("matched_profile_id")
          .eq("batch_id", batchId)
          .eq("exam_index", 2)
          .single();
        return data?.matched_profile_id;
      })
      .toBe(carol.private_profile_id);

    // Picking the same student again changes nothing, and the clear control empties the choice.
    await pickStudent(page, 3, "Carol King");
    await expect(examRow(page, 3)).toContainText("Carol King");
    await examRow(page, 3).getByRole("button", { name: "Clear Student for exam #3" }).click();
    await expect(examRow(page, 3).getByLabel("Student for exam #3", { exact: true })).toContainText("Select student");
  });

  test("D3: students from another course never appear in the picker", async ({ page }) => {
    test.setTimeout(150_000);
    const otherCourse = await createClass({ name: "Exam scan D3 other course" });
    await createUserInClass({ role: "student", class_id: otherCourse.id, name: "Zelda Elsewhere" });
    await openWithCarol(page, "redesign D3");
    const search = await openPicker(page, 3);

    await search.pressSequentially("zelda");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(page.getByText(/No students match/)).toBeVisible();

    await search.fill("alice");
    await expect(page.getByRole("option", { name: "Alice Smith", exact: true })).toBeVisible();
  });
  /** Confirms Alice on exam #1, then picks her on exam #3: the duplicate warning opens (F7). */
  async function pickConfirmedAliceOnExam3(page: Page, label: string) {
    const seeded = await openWithCarol(page, label);
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible({ timeout: 15_000 });
    await pickStudent(page, 3, "Alice Smith");
    return seeded;
  }
  const duplicateWarning = (page: Page) => page.getByRole("alertdialog", { name: "Student already matched" });
  const matchedProfile = async (batchId: number, examIndex: number) => {
    const { data } = await supabase
      .from("exam_scanned_submissions")
      .select("matched_profile_id")
      .eq("batch_id", batchId)
      .eq("exam_index", examIndex)
      .single();
    return data?.matched_profile_id ?? null;
  };

  test("F7: assigning an already-matched student shows the duplicate warning", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await pickConfirmedAliceOnExam3(page, "redesign F7");
    await expect(duplicateWarning(page)).toBeVisible();
    await expect(duplicateWarning(page)).toContainText("exam #1");
    // Nothing was written before the answer.
    expect(await matchedProfile(batchId, 2)).toBeNull();
  });

  test("F8: confirming the warning moves the student and clears the other scan", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId, alice } = await pickConfirmedAliceOnExam3(page, "redesign F8");
    await expect(duplicateWarning(page)).toBeVisible();
    // Yes has focus, so Enter answers it.
    await page.keyboard.press("Enter");
    await expect(duplicateWarning(page)).toBeHidden();
    await expect(examRow(page, 1).getByLabel("Student for exam #1", { exact: true })).toContainText("Select student");
    await expect(examRow(page, 3)).toContainText("Alice Smith");
    expect(await matchedProfile(batchId, 0)).toBeNull();
    expect(await matchedProfile(batchId, 2)).toBe(alice.private_profile_id);
  });

  test("F9: cancelling the warning changes no assignments", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId, alice } = await pickConfirmedAliceOnExam3(page, "redesign F9");
    await expect(duplicateWarning(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(duplicateWarning(page)).toBeHidden();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    expect(await matchedProfile(batchId, 0)).toBe(alice.private_profile_id);
    expect(await matchedProfile(batchId, 2)).toBeNull();
  });
  test("F10: flagging a scan moves it to Flagged and excludes it from submission creation", async ({ page }) => {
    test.setTimeout(180_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign F10");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });
    const counter = page.getByRole("status").filter({ hasText: "reviewed" }).filter({ visible: true });

    // Confirm Alice (#1), then flag Bob (#2, suggested) and verify Flagged + Unflag round-trip.
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(counter).toContainText("1 of 3 reviewed");

    await examRow(page, 2).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 2).getByText("Flagged", { exact: true })).toBeVisible();
    await expect(examRow(page, 2).getByRole("button", { name: "Unflag" })).toBeVisible();
    await expect(counter).toContainText("2 of 3 reviewed");
    await expect(page.getByRole("button", { name: "Create 1 submission(s)" })).toBeEnabled();

    // Unflagging a scan that has a matched student returns it to suggested (Confident).
    await examRow(page, 2).getByRole("button", { name: "Unflag" }).click();
    await expect(examRow(page, 2).getByText("Confident", { exact: true })).toBeVisible();
    await expect(examRow(page, 2).getByRole("button", { name: "Flag" })).toBeVisible();
    await expect(counter).toContainText("1 of 3 reviewed");
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);

    // Unflagging a scan without a student returns it to unmatched (Needs Attention).
    await examRow(page, 3).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 3).getByText("Flagged", { exact: true })).toBeVisible();
    await examRow(page, 3).getByRole("button", { name: "Unflag" }).click();
    await expect(examRow(page, 3).getByText("Needs Attention", { exact: true })).toBeVisible();
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);

    // Flag Bob (#2) again and finalize: only Alice (#1) gets a submission; Flagged #2 is excluded.
    await examRow(page, 2).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 2).getByText("Flagged", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Create 1 submission(s)" }).click();
    await summaryRegion(page).getByRole("button", { name: "Finalize 1 submission(s)" }).click();

    await expect
      .poll(
        async () => {
          await runExamWorker();
          return batchStatus(batchId);
        },
        { timeout: 90_000, intervals: [1000, 2000, 3000] }
      )
      .toBe("completed");

    await expect(examRow(page, 1).getByText("Created", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(examRow(page, 2).getByText("Flagged", { exact: true })).toBeVisible();
    const { data: rows } = await supabase
      .from("exam_scanned_submissions")
      .select("exam_index, match_status, submission_id")
      .eq("batch_id", batchId)
      .order("exam_index");
    expect(rows?.[0]).toMatchObject({ exam_index: 0, match_status: "confirmed" });
    expect(rows?.[0]?.submission_id).not.toBeNull();
    expect(rows?.[1]).toMatchObject({ exam_index: 1, match_status: "skipped", submission_id: null });
  });

  test("D2: confirm, change, and flag decisions persist after a page refresh", async ({ page }) => {
    test.setTimeout(150_000);
    const { course, instructor, extras, assignment, batchId } = await seedUploadedBatch("redesign D2", {
      sheets: [
        { sis: "alice", name: "Alice_Smith" },
        { sis: "bob", name: "Bob_Jones" },
        { sis: "unknown", name: "Nobody_Here" },
        { sis: "unknown", name: "Smudged_Sheet" }
      ],
      extraStudents: ["Carol King"]
    });
    const [carol] = extras;
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });
    const counter = page.getByRole("status").filter({ hasText: "reviewed" }).filter({ visible: true });

    // Confirm #1, flag #2, change student on #3 to Carol King, and flag+unflag #4.
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();

    await examRow(page, 2).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 2).getByText("Flagged", { exact: true })).toBeVisible();

    await pickStudent(page, 3, "Carol King");
    await expect(examRow(page, 3)).toContainText("Carol King");

    await examRow(page, 4).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 4).getByText("Flagged", { exact: true })).toBeVisible();
    await examRow(page, 4).getByRole("button", { name: "Unflag" }).click();
    await expect(examRow(page, 4).getByText("Needs Attention", { exact: true })).toBeVisible();
    await expect(counter).toContainText("2 of 4 reviewed");

    // Reload and verify confirm, flag, change, and unflag all persisted.
    await page.reload();
    await expect(counter).toContainText("2 of 4 reviewed", { timeout: 15_000 });
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(examRow(page, 2).getByText("Flagged", { exact: true })).toBeVisible();
    await expect(examRow(page, 2).getByRole("button", { name: "Unflag" })).toBeVisible();
    await expect(examRow(page, 3)).toContainText("Carol King");
    await expect(examRow(page, 4).getByText("Needs Attention", { exact: true })).toBeVisible();
    await expect(examRow(page, 4).getByRole("button", { name: "Flag" })).toBeVisible();

    const { data: persisted } = await supabase
      .from("exam_scanned_submissions")
      .select("match_status, matched_profile_id")
      .eq("batch_id", batchId)
      .order("exam_index");
    expect(persisted?.map((r) => r.match_status)).toEqual(["confirmed", "skipped", "suggested", "unmatched"]);
    expect(persisted?.[2]?.matched_profile_id).toBe(carol.private_profile_id);
  });

  test("I7, I3: confirming and flagging update the category and the counter, which survives a refresh", async ({
    page
  }) => {
    test.setTimeout(150_000);
    // Alice and Bob are Confident and the unknown sheet needs attention: nothing reviewed yet.
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign I7");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    const counter = page.getByRole("status").filter({ hasText: "reviewed" }).filter({ visible: true });
    await expect(counter).toContainText("0 of 3 reviewed");
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(counter).toContainText("1 of 3 reviewed");

    await examRow(page, 3).getByRole("button", { name: "Flag" }).click();
    await expect(examRow(page, 3).getByText("Flagged", { exact: true })).toBeVisible();
    await expect(counter).toContainText("2 of 3 reviewed");

    // D2: the decisions are stored, so the count is the same after a reload.
    await page.reload();
    await expect(counter).toContainText("2 of 3 reviewed");
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await expect(examRow(page, 3).getByText("Flagged", { exact: true })).toBeVisible();
  });
});

/** Each exam's match status in exam order, read from the database. */
async function matchStatuses(batchId: number) {
  const { data } = await supabase
    .from("exam_scanned_submissions")
    .select("match_status")
    .eq("batch_id", batchId)
    .order("exam_index");
  return (data ?? []).map((r) => r.match_status);
}

test.describe("Scan & Match redesign: bulk confirmation", () => {
  /** Alice and Bob are Confident; the unknown sheet needs attention and is never offered. */
  async function openWithTwoConfident(page: Page, label: string) {
    const seeded = await seedUploadedBatch(label);
    await processToReview(seeded.batchId);
    await loginAsUser(page, seeded.instructor, seeded.course);
    await page.goto(`/course/${seeded.course.id}/manage/assignments/${seeded.assignment.id}/exam/scans`);
    // Counted once the roster loads; before that nothing is Confident.
    await expect(page.getByRole("button", { name: "Confirm all (2)" })).toBeEnabled({ timeout: 15_000 });
    expect(await matchStatuses(seeded.batchId)).toEqual(["suggested", "suggested", "unmatched"]);
    return seeded;
  }
  const spotCheck = (page: Page) => page.getByRole("alertdialog", { name: "Confirm 2 confident matches?" });

  test("F11: Confirm all opens the spot-check dialog without changing matches", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithTwoConfident(page, "redesign F11");
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    const dialog = spotCheck(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("row")).toHaveCount(3); // the header and the two Confident exams
    await expect(dialog).toContainText("Alice Smith");
    await expect(dialog).toContainText("Bob Jones");
    await expect(dialog).not.toContainText("Nobody Here");
    await expect(dialog).not.toContainText("%");
    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);
  });

  test("F12: accepting confirms all confident matches", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithTwoConfident(page, "redesign F12 accept");
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    await spotCheck(page).getByRole("button", { name: "Yes, confirm 2" }).click();
    await expect(spotCheck(page)).toHaveCount(0);
    await expect.poll(() => matchStatuses(batchId)).toEqual(["confirmed", "confirmed", "unmatched"]);
    for (const n of [1, 2]) await expect(examRow(page, n).getByText("Validated", { exact: true })).toBeVisible();
    await expect(examRow(page, 3).getByText("Needs Attention", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "reviewed" })).toContainText("2 of 3 reviewed");
    await expect(page.getByRole("button", { name: "Confirm all (0)" })).toBeDisabled();
  });

  test("F12, I6: No and Esc close the spot-check and change no matches", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithTwoConfident(page, "redesign F12 cancel");
    const confirmAll = page.getByRole("button", { name: "Confirm all (2)" });

    await confirmAll.click();
    await expect(spotCheck(page).getByRole("button", { name: "Yes, confirm 2" })).toBeVisible();
    await spotCheck(page).getByRole("button", { name: "No" }).click();
    await expect(spotCheck(page)).toHaveCount(0);

    await confirmAll.click();
    await expect(spotCheck(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(spotCheck(page)).toHaveCount(0);

    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible();
  });

  test("S4: Yes has focus when the spot-check opens, so Enter confirms", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithTwoConfident(page, "redesign S4 enter");
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    await expect(spotCheck(page).getByRole("button", { name: "Yes, confirm 2" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => matchStatuses(batchId)).toEqual(["confirmed", "confirmed", "unmatched"]);
  });

  test("I9: while the update is out, Yes shows busy and a double click sends one update", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithTwoConfident(page, "redesign I9 confirm all");
    // Hold the bulk update until the busy state has been checked.
    const writes: string[] = [];
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    await page.route("**/rest/v1/exam_scanned_submissions*", async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      writes.push(route.request().url());
      await released;
      await route.continue();
    });

    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    const yes = spotCheck(page).getByRole("button", { name: /Yes, confirm 2/ });
    await yes.dblclick();
    await expect(yes).toBeDisabled();
    await expect(yes).toHaveAttribute("data-loading", "");
    await expect(spotCheck(page).getByRole("button", { name: "No" })).toBeDisabled();
    // Esc can't close it mid-update: the result needs somewhere to show.
    await page.keyboard.press("Escape");
    await expect(spotCheck(page)).toBeVisible();

    release();
    await expect(spotCheck(page)).toHaveCount(0);
    await expect.poll(() => matchStatuses(batchId)).toEqual(["confirmed", "confirmed", "unmatched"]);
    expect(writes).toHaveLength(1);
  });
});

test.describe("Scan & Match redesign: summary and finalization", () => {
  test("F13: the review summary lists each scan's student or flagged status", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openScanMatch(page, "redesign F13");

    // Apply a narrow filter in S3; S7 must still show every scan in the batch.
    const filters = page.getByRole("group", { name: "Show exams by category" }).filter({ visible: true });
    await filters.getByRole("button", { name: "Flagged (1)" }).click();
    await expect(examRow(page, 1)).toHaveCount(0);

    await page.getByRole("button", { name: "Create 1 submission(s)" }).click();
    const summary = summaryRegion(page);
    await expect(summary).toBeVisible();
    await expect(filters).toHaveCount(0);

    const counts = summary.getByRole("group", { name: "Review summary counts" });
    await expect(counts).toContainText("To be created: 1");
    await expect(counts).toContainText("Flagged: 1");
    await expect(counts).toContainText("Not yet reviewed: 2");
    await expect(counts).toContainText("Already created: 0");

    await expect(summary.getByRole("row")).toHaveCount(5); // header + all 4 scans
    await expect(summaryRow(page, 1)).toContainText("Alice Smith");
    await expect(summaryRow(page, 1)).toContainText("Not yet reviewed");
    await expect(summaryRow(page, 2)).toContainText("Bob Jones");
    await expect(summaryRow(page, 2)).toContainText("To be created");
    await expect(summaryRow(page, 3)).toContainText("Nobody Here");
    await expect(summaryRow(page, 3)).toContainText("Not yet reviewed");
    await expect(summaryRow(page, 4)).toContainText("Smudged Sheet");
    await expect(summaryRow(page, 4)).toContainText("Flagged");
    await expect(summary).not.toContainText("%");
    await expect(summary).not.toContainText(/confidence/i);

    // Back to review and Esc both return to S3 without starting finalization.
    await summary.getByRole("button", { name: "Back to review" }).click();
    await expect(summary).toHaveCount(0);
    await expect(filters).toBeVisible();
    expect(await batchStatus(batchId)).toBe("review");

    await page.getByRole("button", { name: "Create 1 submission(s)" }).click();
    await expect(summary).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(summary).toHaveCount(0);
    await expect(filters).toBeVisible();
    expect(await batchStatus(batchId)).toBe("review");
  });

  test("F14: finalizing requests submission creation and shows progress", async ({ page }) => {
    test.setTimeout(150_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign F14");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    for (const n of [1, 2]) {
      await examRow(page, n).getByRole("button", { name: "Confirm" }).click();
      await expect(examRow(page, n).getByText("Validated", { exact: true })).toBeVisible();
    }

    // Hold the finalize RPC briefly so the initial progress state is observable.
    let rpcCalls = 0;
    let releaseRpc!: () => void;
    const rpcReleased = new Promise<void>((resolve) => (releaseRpc = resolve));
    await page.route("**/rest/v1/rpc/enqueue_exam_finalize*", async (route) => {
      rpcCalls++;
      await rpcReleased;
      await route.continue();
    });

    await page.getByRole("button", { name: "Create 2 submission(s)" }).click();
    await summaryRegion(page).getByRole("button", { name: "Finalize 2 submission(s)" }).click();

    const dialog = finalizeDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("status")).toContainText("Creating submissions");

    releaseRpc();
    await expect.poll(() => batchStatus(batchId)).toBe("finalizing");
    expect(rpcCalls).toBe(1);
    await expect(dialog.getByRole("status")).toContainText("Creating submissions: 0 of 2", { timeout: 15_000 });
    // Escape cannot dismiss the progress dialog while submissions are being created.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  });

  test("F15: success tags the batch Submissions created; failure shows an error and returns to the summary", async ({
    page
  }) => {
    test.setTimeout(180_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign F15");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    for (const n of [1, 2]) {
      await examRow(page, n).getByRole("button", { name: "Confirm" }).click();
      await expect(examRow(page, n).getByText("Validated", { exact: true })).toBeVisible();
    }

    // Failure path: simulated RPC error closes S8 and returns to S7 with a descriptive error and no success text.
    const failRoute = "**/rest/v1/rpc/enqueue_exam_finalize*";
    await page.route(failRoute, async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "simulated finalize failure" })
      });
    });

    await page.getByRole("button", { name: "Create 2 submission(s)" }).click();
    await summaryRegion(page).getByRole("button", { name: "Finalize 2 submission(s)" }).click();

    await expect(finalizeDialog(page)).toHaveCount(0);
    await expect(summaryRegion(page)).toBeVisible();
    await expect(summaryRegion(page).getByRole("alert")).toContainText(/simulated finalize failure/i);
    await expect(page.getByText("Submissions created").filter({ visible: true })).toHaveCount(0);
    expect(await batchStatus(batchId)).toBe("review");

    // Success path: removing the fault lets the instructor retry from S7 and complete.
    await page.unroute(failRoute);
    await summaryRegion(page).getByRole("button", { name: "Finalize 2 submission(s)" }).click();
    await expect(finalizeDialog(page)).toBeVisible();

    await expect
      .poll(
        async () => {
          await runExamWorker();
          return batchStatus(batchId);
        },
        { timeout: 90_000, intervals: [1000, 2000, 3000] }
      )
      .toBe("completed");

    await expect(finalizeDialog(page)).toHaveCount(0, { timeout: 15_000 });
    await expect(summaryRegion(page)).toHaveCount(0);
    await expect(page.getByText("Submissions created").filter({ visible: true })).toBeVisible({ timeout: 15_000 });
    for (const n of [1, 2]) {
      await expect(examRow(page, n).getByText("Created", { exact: true })).toBeVisible({ timeout: 15_000 });
    }
  });
  test("C4: match editing is unavailable once the batch is finalizing or completed", async ({ page }) => {
    test.setTimeout(180_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign C4");
    await processToReview(batchId);
    const { error: confirmErr } = await supabase
      .from("exam_scanned_submissions")
      .update({ match_status: "confirmed" })
      .eq("batch_id", batchId)
      .eq("exam_index", 0);
    expect(confirmErr).toBeNull();

    // Queue finalization through the real RPC so the batch enters finalizing before the worker runs.
    const { error: enqueueErr } = await supabase.rpc("enqueue_exam_finalize", { p_batch_id: batchId });
    expect(enqueueErr).toBeNull();
    expect(await batchStatus(batchId)).toBe("finalizing");

    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(page.getByText("Creating submissions", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 15_000
    });
    await expect(
      page.getByRole("status").filter({ hasText: "Creating submissions: 0 of 1" }).filter({ visible: true })
    ).toBeVisible();

    const assertAllEditingLocked = async () => {
      await expect(page.getByRole("button", { name: /^Confirm all/ }).filter({ visible: true })).toBeDisabled();
      await expect(
        page.getByRole("button", { name: /^Create \d+ submission/ }).filter({ visible: true })
      ).toBeDisabled();
      for (const n of [1, 2, 3]) {
        const row = examRow(page, n);
        await expect(row.getByLabel(`Student for exam #${n}`, { exact: true })).toBeDisabled();
        await expect(row.getByRole("button", { name: /^(Confirm|Unconfirm)$/ })).toBeDisabled();
        await expect(row.getByRole("button", { name: /^(Flag|Unflag)$/ })).toBeDisabled();
      }
      // Keyboard shortcuts are also blocked on frozen batches.
      await examRow(page, 2).getByRole("cell", { name: "#2", exact: true }).click();
      await page.keyboard.press("Enter");
      await page.keyboard.press("f");
      await page.keyboard.press("r");
      await expect(page.getByLabel("Search students")).toHaveCount(0);
    };

    await assertAllEditingLocked();
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);

    // Let the real worker finish so the batch transitions to completed.
    await expect
      .poll(
        async () => {
          await runExamWorker();
          return batchStatus(batchId);
        },
        { timeout: 90_000, intervals: [1000, 2000, 3000] }
      )
      .toBe("completed");

    await expect(page.getByText("Submissions created").filter({ visible: true })).toBeVisible({ timeout: 15_000 });
    await expect(examRow(page, 1).getByText("Created", { exact: true })).toBeVisible({ timeout: 15_000 });
    await assertAllEditingLocked();
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);
  });
});

test.describe("Scan & Match redesign: keyboard and feedback", () => {
  test("I5: arrow keys move the selected scan", async ({ page }) => {
    test.setTimeout(150_000);
    await openWithCarol(page, "redesign I5");
    await examRow(page, 1).getByRole("cell", { name: "#1", exact: true }).click();
    await expect(examRow(page, 1)).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("ArrowDown");
    await expect(examRow(page, 2)).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("ArrowUp");
    await expect(examRow(page, 1)).toHaveAttribute("aria-current", "true");
  });
  test("F16: Enter confirms, F flags, R opens the roster, Esc closes it", async ({ page }) => {
    test.setTimeout(150_000);
    await openWithCarol(page, "redesign F16");
    // #1 is Confident: Enter confirms it.
    await examRow(page, 1).getByRole("cell", { name: "#1", exact: true }).click();
    await page.keyboard.press("Enter");
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    // #3 is Needs Attention: F flags it, F again unflags it.
    await examRow(page, 3).getByRole("cell", { name: "#3", exact: true }).click();
    await page.keyboard.press("f");
    await expect(examRow(page, 3).getByText("Flagged", { exact: true })).toBeVisible();
    await page.keyboard.press("f");
    await expect(examRow(page, 3).getByText("Needs attention", { exact: false })).toBeVisible();
    // R opens the roster with the search box focused; Esc closes it.
    await page.keyboard.press("r");
    await expect(page.getByLabel("Search students")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Search students")).toBeHidden();
  });
  test("F16: typing in the roster search does not trigger shortcuts", async ({ page }) => {
    test.setTimeout(150_000);
    await openWithCarol(page, "redesign F16 typing");
    await examRow(page, 3).getByRole("cell", { name: "#3", exact: true }).click();
    const search = await openPicker(page, 3);
    // "f" and "r" are shortcuts; typed into the search they are just letters.
    await page.keyboard.type("fr");
    await expect(search).toHaveValue("fr");
    await expect(examRow(page, 3).getByText("Flagged", { exact: true })).toHaveCount(0);
  });
  test("I4: unavailable actions are disabled", async ({ page }) => {
    test.setTimeout(180_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign I4");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    // No confirmed scans yet: Create submissions is disabled.
    await expect(page.getByRole("button", { name: "Create 0 submission(s)" })).toBeDisabled();

    // No scan is selected yet: keyboard shortcuts do nothing.
    await expect(page.locator('tr[aria-current="true"]').filter({ visible: true })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await page.keyboard.press("f");
    await page.keyboard.press("r");
    await expect(page.getByLabel("Search students")).toHaveCount(0);
    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);

    // Unmatched scan (#3, no student): Confirm button is disabled and Enter does nothing.
    await expect(examRow(page, 3).getByRole("button", { name: "Confirm" })).toBeDisabled();
    await examRow(page, 3).getByRole("cell", { name: "#3", exact: true }).click();
    await page.keyboard.press("Enter");
    await expect(examRow(page, 3).getByText("Needs Attention", { exact: true })).toBeVisible();
    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);

    // Once all Confident scans are confirmed, Confirm all (0) becomes disabled.
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    await page
      .getByRole("alertdialog", { name: "Confirm 2 confident matches?" })
      .getByRole("button", { name: "Yes, confirm 2" })
      .click();
    await expect(page.getByRole("button", { name: "Confirm all (0)" })).toBeDisabled();

    // Finalize the batch: Created rows and completed batch disable all match-editing actions and shortcuts.
    await page.getByRole("button", { name: "Create 2 submission(s)" }).click();
    await summaryRegion(page).getByRole("button", { name: "Finalize 2 submission(s)" }).click();
    await expect
      .poll(
        async () => {
          await runExamWorker();
          return batchStatus(batchId);
        },
        { timeout: 90_000, intervals: [1000, 2000, 3000] }
      )
      .toBe("completed");

    await expect(examRow(page, 1).getByText("Created", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(examRow(page, 1).getByLabel("Student for exam #1", { exact: true })).toBeDisabled();
    await expect(examRow(page, 1).getByRole("button", { name: "Confirm" })).toBeDisabled();
    await expect(examRow(page, 1).getByRole("button", { name: "Flag" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Create 0 submission(s)" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Confirm all (0)" })).toBeDisabled();

    await examRow(page, 1).getByRole("cell", { name: "#1", exact: true }).click();
    await page.keyboard.press("Enter");
    await page.keyboard.press("f");
    await page.keyboard.press("r");
    await expect(page.getByLabel("Search students")).toHaveCount(0);
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "confirmed", "unmatched"]);
  });

  test("I6: each dialog has visible confirm and cancel controls, and Esc cancels", async ({ page }) => {
    test.setTimeout(150_000);
    const { batchId } = await openWithCarol(page, "redesign I6");

    // Spot-check dialog (S4): visible confirm/cancel buttons, Esc and No both close without writing.
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    const spotCheckDialog = page.getByRole("alertdialog", { name: "Confirm 2 confident matches?" });
    await expect(spotCheckDialog.getByRole("button", { name: "Yes, confirm 2" })).toBeVisible();
    await expect(spotCheckDialog.getByRole("button", { name: "No" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(spotCheckDialog).toHaveCount(0);
    await page.getByRole("button", { name: "Confirm all (2)" }).click();
    await spotCheckDialog.getByRole("button", { name: "No" }).click();
    await expect(spotCheckDialog).toHaveCount(0);
    expect(await matchStatuses(batchId)).toEqual(["suggested", "suggested", "unmatched"]);

    // Duplicate warning dialog (S6): visible confirm/cancel buttons, Esc and No both leave assignments intact.
    await examRow(page, 1).getByRole("button", { name: "Confirm" }).click();
    await expect(examRow(page, 1).getByText("Validated", { exact: true })).toBeVisible();
    await pickStudent(page, 3, "Alice Smith");
    const dupDialog = page.getByRole("alertdialog", { name: "Student already matched" });
    await expect(dupDialog.getByRole("button", { name: "Yes, move student" })).toBeVisible();
    await expect(dupDialog.getByRole("button", { name: "No" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dupDialog).toHaveCount(0);
    await pickStudent(page, 3, "Alice Smith");
    await dupDialog.getByRole("button", { name: "No" }).click();
    await expect(dupDialog).toHaveCount(0);
    expect(await matchStatuses(batchId)).toEqual(["confirmed", "suggested", "unmatched"]);

    // Scan preview dialog: visible close control and Esc dismisses it.
    await examRow(page, 1).getByRole("button", { name: "View scan" }).click();
    const previewDialog = page.getByRole("dialog", { name: "Scan of exam #1" });
    await expect(previewDialog).toBeVisible();
    await expect(previewDialog.getByRole("button", { name: /close/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(previewDialog).toBeHidden();

    // Review summary (S7): visible Finalize and Back to review controls, Esc returns to the scan table.
    await page.getByRole("button", { name: "Create 1 submission(s)" }).click();
    const summary = summaryRegion(page);
    await expect(summary.getByRole("button", { name: "Finalize 1 submission(s)" })).toBeVisible();
    await expect(summary.getByRole("button", { name: "Back to review" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(summary).toHaveCount(0);
    expect(await batchStatus(batchId)).toBe("review");
  });
  test("I8: opening roster search focuses the search field", async ({ page }) => {
    test.setTimeout(150_000);
    await openWithCarol(page, "redesign I8");
    const search = await openPicker(page, 3);
    await expect(search).toBeFocused();
    // Typing goes straight into the search box, with no click first.
    await page.keyboard.type("car");
    await expect(search).toHaveValue("car");
    await expect(page.getByRole("option", { name: "Carol King", exact: true })).toBeVisible();
  });
  test("I9: a loading indicator shows during slow operations and blocks repeat submits", async ({ page }) => {
    test.setTimeout(150_000);
    const { course, instructor, assignment, batchId } = await seedUploadedBatch("redesign I9");
    await processToReview(batchId);
    await loginAsUser(page, instructor, course);
    await page.goto(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`);
    await expect(examRow(page, 1).getByText("Confident", { exact: true })).toBeVisible({ timeout: 15_000 });

    // Slow row Confirm: loading indicator appears, row/bulk actions disable, and repeat clicks send one PATCH.
    let patchCount = 0;
    let releasePatch!: () => void;
    const patchReleased = new Promise<void>((resolve) => (releasePatch = resolve));
    const scansRoute = "**/rest/v1/exam_scanned_submissions*";
    await page.route(scansRoute, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      patchCount++;
      await patchReleased;
      await route.continue();
    });

    const row1 = examRow(page, 1);
    const confirmBtn = row1.getByRole("button", { name: /Confirm/ });
    await confirmBtn.dblclick();
    await expect(confirmBtn).toBeDisabled();
    await expect(confirmBtn).toHaveAttribute("data-loading", "");
    await expect(row1.getByRole("button", { name: "Flag" })).toBeDisabled();
    await expect(row1.getByLabel("Student for exam #1", { exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Confirm all (2)" }).filter({ visible: true })).toBeDisabled();
    await expect.poll(() => patchCount).toBe(1);
    await page.keyboard.press("Enter");
    expect(patchCount).toBe(1);

    releasePatch();
    await expect(row1.getByText("Validated", { exact: true })).toBeVisible();
    expect(patchCount).toBe(1);
    await page.unroute(scansRoute);

    // Slow Finalize: progress dialog opens with loading indicator and double-click fires one RPC.
    let rpcCount = 0;
    let releaseRpc!: () => void;
    const rpcReleased = new Promise<void>((resolve) => (releaseRpc = resolve));
    const finalizeRoute = "**/rest/v1/rpc/enqueue_exam_finalize*";
    await page.route(finalizeRoute, async (route) => {
      rpcCount++;
      await rpcReleased;
      await route.continue();
    });

    await page.getByRole("button", { name: "Create 1 submission(s)" }).filter({ visible: true }).click();
    const finalizeBtn = summaryRegion(page).getByRole("button", { name: "Finalize 1 submission(s)" });
    await finalizeBtn.dblclick();
    await expect(finalizeDialog(page)).toBeVisible();
    await expect(finalizeDialog(page).getByRole("status")).toContainText("Creating submissions");
    await expect.poll(() => rpcCount).toBe(1);

    releaseRpc();
    await expect.poll(() => batchStatus(batchId)).toBe("finalizing");
    expect(rpcCount).toBe(1);
    await page.unroute(finalizeRoute);
  });
});

test.describe("Scan & Match redesign: access control", () => {
  test("C2: instructors and staff can open the page; students cannot", async ({ page, browser }) => {
    test.setTimeout(180_000);
    const { course, instructor, alice, assignment, batchId } = await seedUploadedBatch("redesign C2");
    await processToReview(batchId);
    const grader = await createUserInClass({ role: "grader", class_id: course.id, name: "Course Grader" });
    const scansUrl = `/course/${course.id}/manage/assignments/${assignment.id}/exam/scans`;

    // Instructor can load Scan & Match and see the review table.
    const scansUrlPattern = new RegExp(`/course/${course.id}/manage/assignments/${assignment.id}/exam/scans/?$`);
    await loginAsUser(page, instructor, course);
    await page.goto(scansUrl);
    await expect(page).toHaveURL(scansUrlPattern);
    await expect(page.getByRole("heading", { name: "Scan & Match" }).filter({ visible: true })).toBeVisible({
      timeout: 15_000
    });
    await expect(examRow(page, 1)).toBeVisible();

    // Course grader (staff) can also access Scan & Match.
    const graderContext = await browser.newContext();
    try {
      const graderPage = await graderContext.newPage();
      await loginAsUser(graderPage, grader, course);
      await graderPage.goto(scansUrl);
      await expect(graderPage).toHaveURL(scansUrlPattern);
      await expect(graderPage.getByRole("heading", { name: "Scan & Match" }).filter({ visible: true })).toBeVisible({
        timeout: 15_000
      });
    } finally {
      await graderContext.close();
    }

    // Student in the same course is redirected away from /manage/ to the course home page.
    const studentContext = await browser.newContext();
    try {
      const studentPage = await studentContext.newPage();
      await loginAsUser(studentPage, alice, course);
      await studentPage.goto(scansUrl);
      await expect(studentPage).toHaveURL(new RegExp(`/course/${course.id}/?$`));
      await expect(studentPage.getByRole("heading", { name: "Scan & Match" }).filter({ visible: true })).toHaveCount(0);
    } finally {
      await studentContext.close();
    }

    // Unauthenticated visitor cannot reach Scan & Match.
    const anonContext = await browser.newContext();
    try {
      const anonPage = await anonContext.newPage();
      await anonPage.goto(scansUrl);
      await expect(anonPage).not.toHaveURL(/\/exam\/scans/);
      await expect(anonPage.getByRole("heading", { name: "Scan & Match" }).filter({ visible: true })).toHaveCount(0);
    } finally {
      await anonContext.close();
    }
  });
});
