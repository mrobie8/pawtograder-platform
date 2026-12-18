# Testing guide: Scan & Match redesign

This guide explains what our Scan & Match tests cover, how to run them, and how to read the output. Requirement IDs come from Part 4 of [FinalSpecs.md](FinalSpecs.md), and any spec changes are logged in [Changelog.md](Changelog.md).

## How to run the tests

### Unit and component tests (Jest, no database needed)

This is the fastest way to check our logic and UI components. It runs all 22 Scan & Match unit test files (274 tests) with no Docker or Supabase required:

```bash
npx jest "scan-match|exam-scan|exam-roster|roster-picker|scan-preview|use-scan-review|issue-1262|issue-1265|issue-1270"
```

Run a single test file by passing its path:

```bash
npx jest tests/unit/scan-match-summary-finalize.test.tsx
```

Run the same suite with Jest coverage scoped to our Scan & Match source files:

```bash
npx jest --coverage \
  --collectCoverageFrom="lib/exam/{scanReview,scanReviewData,scanDuplicates,rosterSearch,scanShortcuts,scanBatchStatus}.ts" \
  --collectCoverageFrom="hooks/{useScanReview,useScanReviewShortcuts,useScanImages}.ts" \
  --collectCoverageFrom="components/exam/{ScanTable,ScanRow,ScanCategoryBadge,ScanCategoryFilter,RosterPicker,SpotCheckDialog,DuplicateStudentDialog,ScanPreview,ReviewSummary,FinalizeProgressDialog}.tsx" \
  --collectCoverageFrom="app/course/[course_id]/manage/assignments/[assignment_id]/exam/MatchReview.tsx" \
  --collectCoverageFrom="app/course/[course_id]/manage/assignments/[assignment_id]/exam/scans/page.tsx" \
  "scan-match|exam-scan|exam-roster|roster-picker|scan-preview|use-scan-review|issue-1262|issue-1265|issue-1270"
```

Running bare `npm test` executes the whole upstream Pawtograder repo (around 260 files). Four unrelated upstream tests expect `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, and two upstream source-scanning tests fail on Windows due to CRLF line endings and path separators. The targeted command above runs only our Scan & Match unit suite and passes cleanly on macOS, Linux, and Windows.

### End-to-end and database integration tests (Playwright)

The Playwright suite drives a real browser against Next.js, a local Supabase database, and the `exam-async-worker` edge function. Follow [Instructions.md](Instructions.md) to start Supabase, Edge Functions, and the production build on port 3001, then run:

```bash
BASE_URL=http://localhost:3001 npx playwright test --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts tests/e2e/exam-scan-review-data-db.spec.ts
```

In PowerShell on Windows:

```powershell
$env:BASE_URL="http://localhost:3001"; npx playwright test --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts tests/e2e/exam-scan-review-data-db.spec.ts
```

Add `tests/e2e/exam-scan-review-ui.spec.ts` to that command if you also want to run the existing platform regression tests for Scan & Match.

To debug one test quickly against `npm run dev` on port 3000:

```bash
npm run test:e2e:local -- --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts -g "F10"
```

### Reading the results

- Jest prints `PASS` or `FAIL` per file and a final summary of passed suites and tests. You will see React 18 `ReactDOMTestUtils.act` and Chakra popover `act(...)` warnings in stderr during jsdom runs. Those are harmless library warnings and do not mean a test failed if Jest reports `PASS`.
- Playwright uses the `list` reporter locally, printing each test name with its requirement ID (such as `F1`, `F13`, `C4`) and status. After a run, open the HTML report (with failure screenshots and traces) using:

```bash
npx playwright show-report
```

- Every test is independent. Playwright tests each seed a fresh course, users, and scan batch, and Jest tests reset mocks in `beforeEach`, so one failure does not affect other tests.

## What is tested

### Functional requirements (F1 to F16)

| ID  | Requirement                         | Automated coverage                                                                                                                                                 | Edge and error cases checked                                                                                                                                                                              |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Display Scan Batches                | Unit (`scan-match-batches.test.tsx`, `issue-1262-scan-progress.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                | All 7 backend statuses (`uploaded` through `error`), unknown status fallback, empty batch list, missing template prompt, load failure + Retry                                                             |
| F2  | Display Scanned Exams               | Unit (`scan-match-review-view.test.tsx`, `scan-preview.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                        | Detected name, SIS ID, identity crops, whole-page fallback when identity regions are missing, no confidence percentage rendered                                                                           |
| F3  | Select a Scan                       | Unit (`use-scan-review.test.tsx`, `scan-match-review-view.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                     | Clicking a row selects it and shows its actions; clicking inside the student picker does not change the selected row                                                                                      |
| F4  | Confirm a Student Match             | Unit (`use-scan-review.test.tsx`, `scan-match-unconfirm.test.tsx`, `issue-1265-*.test.*`), E2E (`exam-scan-match-redesign.spec.ts`, `exam-scan-review-ui.spec.ts`) | Confirm moves scan to Validated and updates counter; Confirm stays disabled with no student; name-disagreement prompt focuses Cancel; Unconfirm returns scan to Needs Attention and drops counter         |
| F5  | Search the Student Roster           | Unit (`exam-roster-search.test.ts`, `roster-picker.test.tsx`, `issue-1270-match-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                        | Name and email search, accent and word-order insensitivity, duplicate names told apart by email, empty-results message; student ID search not built (see [Changelog.md](Changelog.md))                    |
| F6  | Manually Assign a Student           | Unit (`roster-picker.test.tsx`, `use-scan-review.test.tsx`, `issue-1270-match-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                          | Picking a student saves to DB, re-picking the same student is a no-op, Clear resets the scan to unmatched, stale-update conflict toast                                                                    |
| F7  | Detect Duplicate Matches            | Unit (`exam-scan-match-duplicates.test.ts`, `scan-match-duplicate-dialog.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)          | Duplicate warning opens before any DB update on both student pick and Confirm; ignores unconfirmed suggestions                                                                                            |
| F8  | Resolve Duplicate Matches           | Unit (`exam-scan-match-duplicates.test.ts`, `scan-match-duplicate-dialog.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                      | Reassign clears the other exam first then updates the target; shows a recovery message if the second update fails partway                                                                                 |
| F9  | Cancel Duplicate Reassignment       | Unit (`exam-scan-match-duplicates.test.ts`, `scan-match-duplicate-dialog.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                      | Clicking No or pressing Escape leaves both scans unchanged in UI and DB                                                                                                                                   |
| F10 | Flag a Scan                         | Unit (`scan-match-flag-unflag.test.tsx`, `exam-scan-review-data.test.ts`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                    | Flagging excludes a scan from finalization; Unflag restores `suggested` or `unmatched` depending on whether a student is matched; guarded-update conflicts and DB errors                                  |
| F11 | Bulk Confirmation Spot-Check        | Unit (`scan-match-spot-check.test.tsx`, `exam-scan-match-categories.test.ts`), E2E (`exam-scan-match-redesign.spec.ts`)                                            | Lists only Confident scans (no Needs Attention rows, no confidence numbers) and writes nothing until accepted                                                                                             |
| F12 | Confirm or Cancel Bulk Confirmation | Unit (`scan-match-spot-check.test.tsx`, `exam-scan-review-data.test.ts`), E2E (`exam-scan-match-redesign.spec.ts`)                                                 | Accepting confirms all eligible Confident matches; No/Esc changes nothing; rows modified after the dialog opened are skipped and reported; errors keep the dialog open                                    |
| F13 | Display Review Summary              | Unit (`scan-match-summary-finalize.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                | Lists every scan in the batch even when a category filter was active, shows summary counts and leftover-exams lock warning, renders no confidence, Back/Esc return to S3                                  |
| F14 | Finalize Reviewed Scans             | Unit (`scan-match-summary-finalize.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                | Calls `enqueue_exam_finalize`, opens non-dismissible progress dialog with live `Creating submissions: X of Y` count, ignores Escape while finalizing                                                      |
| F15 | Display Finalization Results        | Unit (`scan-match-summary-finalize.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                | Success returns to Scan & Match with `Submissions created` status and `Created` rows; immediate RPC failure and background `error` both return to Review Summary with an alert and no false success text  |
| F16 | Keyboard Shortcuts                  | Unit (`exam-scan-shortcuts.test.ts`, `use-scan-review-shortcuts.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                               | `Enter` confirms or unconfirms, `F` flags/unflags, `R` opens the picker, `Esc` closes picker/summary; ignored while typing in inputs, with modifier keys, on held keys, or while dialogs/prompts are open |

### Data requirements (D1 to D6)

| ID  | Requirement                  | Automated coverage                                                                                                                                                           | Notes                                                                                                                                                           |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Retrieve Scan Data           | Unit (`exam-scan-review-data.test.ts`), DB integration (`exam-scan-review-data-db.spec.ts`)                                                                                  | Loaded rows match stored DB rows in exam order; failed loads return error messages instead of silently showing an empty table                                   |
| D2  | Persist Review Decisions     | Unit (`exam-scan-review-data.test.ts`, `issue-1265-decision-writes.test.tsx`), DB integration (`exam-scan-review-data-db.spec.ts`), E2E (`exam-scan-match-redesign.spec.ts`) | Confirm, student pick, flag, and unflag survive full page reloads; out-of-date guarded updates refuse to overwrite newer changes                                |
| D3  | Retrieve Course Roster       | Unit (`exam-roster-search.test.ts`, `exam-scan-review-data.test.ts`), DB integration (`exam-scan-review-data-db.spec.ts`), E2E (`exam-scan-match-redesign.spec.ts`)          | Students enrolled in a different course never appear in the picker                                                                                              |
| D4  | Display Match Confidence     | Unit (`scan-match-review-view.test.tsx`, `scan-match-summary-finalize.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                   | Requirement withdrawn after client feedback (SCRUM-5; see [Changelog.md](Changelog.md)). Tests assert that confidence percentages and reason codes never render |
| D5  | Retrieve Scanned Images      | Unit (`scan-preview.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`, `exam-scan-review-ui.spec.ts`)                                                                      | Identity crops, full-page fallback, signed URLs, missing page record, signing error (403), broken image load, and Retry recovery                                |
| D6  | Retrieve Finalization Status | Unit (`scan-match-summary-finalize.test.tsx`, `issue-1262-scan-progress.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`, `exam-scan-review-ui.spec.ts`)                  | Polls during `finalizing`, updates `X of Y` live, handles `completed` and `error` transitions, and stops polling once done                                      |

### Interface and interaction requirements (I1 to I10)

| ID  | Requirement                 | Automated coverage                                                                                                                                                                                                                                             | Notes                                                                                                                                           |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Display Review Categories   | Unit (`exam-scan-match-categories.test.ts`, `scan-match-review-view.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                           | All 5 categories (`Needs Attention`, `Confident`, `Validated`, `Flagged`, `Created`) plus category filter buttons with live counts              |
| I2  | Highlight Selected Scan     | Unit (`scan-match-review-view.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                                                                                             | Checks `aria-current="true"`, computed background color change, and that only one row stays selected                                            |
| I3  | Update Review Feedback      | Unit (`use-scan-review.test.tsx`, `scan-match-flag-unflag.test.tsx`, `scan-match-unconfirm.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                                | Row category badge and progress counter update together on confirm, unconfirm, flag, and unflag                                                 |
| I4  | Disable Unavailable Actions | Unit (`scan-match-flag-unflag.test.tsx`, `exam-scan-shortcuts.test.ts`, `use-scan-review.test.tsx`, `issue-1270-match-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                              | Buttons disable and shortcuts do nothing when nothing is selected, when a scan has no student, when counts are 0, and on Created or frozen rows |
| I5  | Keyboard Navigation         | Unit (`exam-scan-shortcuts.test.ts`, `use-scan-review-shortcuts.test.tsx`, `use-scan-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                               | ArrowUp and ArrowDown walk visible filtered rows and stop at either end                                                                         |
| I6  | Dialog Controls             | Unit (`scan-match-spot-check.test.tsx`, `scan-match-duplicate-dialog.test.tsx`, `scan-match-summary-finalize.test.tsx`, `roster-picker.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                    | Visible confirm/cancel controls and Escape dismissal across spot-check, duplicate warning, scan preview, and review summary                     |
| I7  | Display Review Progress     | Unit (`exam-scan-match-categories.test.ts`, `use-scan-review.test.tsx`, `scan-match-review-view.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                           | `N of M reviewed` counts Validated, Flagged, and Created over the full batch even while filtered, sits in `role="status"`, and survives reloads |
| I8  | Roster Search Focus         | Unit (`roster-picker.test.tsx`, `issue-1270-match-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                                                                  | Opening the picker puts focus straight into the search box so typing works without another click                                                |
| I9  | Display Loading States      | Unit (`scan-match-spot-check.test.tsx`, `scan-match-summary-finalize.test.tsx`, `use-scan-review.test.tsx`, `issue-1262-scan-progress.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                     | Holds network calls to check loading states (`data-loading`, progress dialog spinner) and confirms double-clicks send only one request          |
| I10 | Display Error Feedback      | Unit (`scan-match-spot-check.test.tsx`, `scan-match-flag-unflag.test.tsx`, `scan-match-unconfirm.test.tsx`, `scan-match-summary-finalize.test.tsx`, `use-scan-review.test.tsx`, `issue-1262-scan-progress.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`) | Descriptive error alerts and toasts on failed loads, failed updates, stale conflicts, image errors, and failed finalization                     |

### Constraint requirements (C1 to C5)

| ID  | Requirement                        | Automated coverage                                                                                                                                                                                                                                      | Notes                                                                                                                                                                                                     |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Existing Application Integration   | Build check (`npm run build`)                                                                                                                                                                                                                           | Compiles the full Next.js app with our Scan & Match routes and components                                                                                                                                 |
| C2  | Authentication and Authorization   | Unit (`scan-match-access.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`, `exam-scan-review-ui.spec.ts`)                                                                                                                                            | Instructors and graders can open `/exam/scans`, while students and signed-out visitors are redirected; storage RLS checks in `exam-scan-review-ui.spec.ts` confirm only course staff can sign scan images |
| C3  | Existing Backend Integration       | Unit (`exam-scan-review-data.test.ts`), DB integration (`exam-scan-review-data-db.spec.ts`), E2E (`exam-scan-match-redesign.spec.ts`)                                                                                                                   | All reads and updates go through existing Supabase tables (`exam_scan_batches`, `exam_scanned_submissions`, `exam_scan_pages`) and RPCs (`enqueue_exam_process_batch`, `enqueue_exam_finalize`)           |
| C4  | Prevent Changes After Finalization | Unit (`scan-match-flag-unflag.test.tsx`, `scan-match-unconfirm.test.tsx`, `use-scan-review.test.tsx`, `issue-1262-scan-progress.test.tsx`, `issue-1270-match-review.test.tsx`), E2E (`exam-scan-match-redesign.spec.ts`, `exam-scan-review-ui.spec.ts`) | Editing buttons, student pickers, and shortcuts stay locked in `finalizing`, `completed`, and `error` batches, and on `Created` rows                                                                      |
| C5  | Repository Contribution Workflow   | Manual (GitHub repository inspection)                                                                                                                                                                                                                   | Checked on GitHub; see manual checks below                                                                                                                                                                |

## What is not tested automatically

A few requirements rely on a build step or manual check rather than a Jest or Playwright assertion:

- C1 (Existing Application Integration): Run `npm run build` at the repo root and make sure it exits with code 0, then launch the app with [Instructions.md](Instructions.md) and open `/course/<id>/manage/assignments/<id>/exam/scans`.
- C5 (Repository Contribution Workflow): Open [mrobie8/pawtograder-platform](https://github.com/mrobie8/pawtograder-platform) on GitHub to confirm the repo is a fork of Pawtograder and review the merged PRs (`#1` through `#9` plus follow-up commits on `staging`).
- I1 and I2 visual layout check: Automated tests verify badge text, `aria-current="true"`, and computed highlight backgrounds, but visual spacing is easiest to verify by eye. Open **Midterm Exam 2** locally, click through a few rows, toggle the category filters, and confirm the blue left selection bar and badges stay legible without crowding the student picker.
- F5 student ID search: Not built because the roster query currently returns names and emails without student IDs (see [Changelog.md](Changelog.md)). Automated tests cover name and email search.

## Coverage and tooling

Measured Jest coverage across all 21 Scan & Match source files (22 unit suites, 274 tests):

| Layer                                    | Statements | Branches   | Functions  | Lines      |
| ---------------------------------------- | ---------- | ---------- | ---------- | ---------- |
| Model (`lib/exam/`)                      | 98.96%     | 93.14%     | 100%       | 99.33%     |
| Controller (`hooks/`)                    | 90.89%     | 80.22%     | 95.00%     | 93.25%     |
| View (`components/exam/`)                | 88.83%     | 84.87%     | 88.31%     | 90.80%     |
| `MatchReview.tsx`                        | 96.96%     | 96.36%     | 100%       | 100%       |
| `scans/page.tsx`                         | 88.75%     | 75.80%     | 100%       | 93.19%     |
| **Total (21 Scan & Match source files)** | **91.77%** | **84.14%** | **94.69%** | **93.97%** |

Additional tooling used across development and verification:

- ESLint and Prettier (`npm run lint`, `npm run format`) check code style and formatting on every change.
- Accessibility semantics are asserted directly in unit and E2E tests: `role="status"` live regions for the review counter and finalization progress, `role="alert"` and `role="alertdialog"` for warnings and errors, `aria-current="true"` for selected rows, `role="combobox"` / `aria-activedescendant` for the roster picker, and focus return after closing inline prompts.
- Playwright captures failure screenshots and traces (`trace: "on-first-retry"`) for debugging browser failures.
- The repository carries upstream Pawtograder's GitHub Actions workflows (`.github/workflows/lint.yml` and `.github/workflows/deploy.yml`) targeting upstream's self-hosted CI runner pool, so our fork runs the same lint, Jest, and Playwright commands locally before merging PRs.

## Test organization

We use the two frameworks already set up in Pawtograder:

- Jest 30 + React Testing Library (`jsdom`) for fast unit and component tests under `tests/unit/`. Supabase calls are mocked so the whole Scan & Match unit suite finishes in a few seconds with no database.
- Playwright 1.54 for browser E2E tests and live-database integration tests under `tests/e2e/`, running against local Supabase with real Postgres RLS policies, match-freeze triggers, and `exam-async-worker` (`EXAM_VISION_PROVIDER=fake`).

### Directory and file map

Unit and component tests (`tests/unit/`):

- `scan-match-batches.test.tsx`: `scanBatchStatus` labels and `ExamScansPage` batch list, empty state, missing template state, and load-error retry (F1).
- `exam-scan-match-categories.test.ts`: pure category rules, category counts, review progress calculation, and `Confident` eligibility for bulk confirm (I1, I3, I7, F11).
- `exam-scan-match-duplicates.test.ts`: duplicate confirmed-student detection and two-step reassignment ordering plus partial failure handling (F7 to F9).
- `exam-roster-search.test.ts`: roster filtering by name and email, accent folding, word order, and course scoping (F5, D3).
- `exam-scan-shortcuts.test.ts`: key-to-action mapping and pause rules for typing, dialogs, held keys, and locked rows (F16, I4 to I6).
- `use-scan-review-shortcuts.test.tsx`: document-level keyboard listener dispatch and `isTypingTarget` / `isActivatable` DOM guards (F16, I5, I6).
- `exam-scan-review-data.test.ts`: data-access layer queries, guarded updates, unflag, unconfirm, bulk confirm, and `enqueue_exam_finalize` (D1, D2, C3).
- `use-scan-review.test.tsx`: controller hook state transitions, selection, filtering, progress, dialogs, and concurrency locks.
- `scan-match-review-view.test.tsx`: scan table rendering, category badges, progress status region, row highlight, and zero confidence leakage (F2, F3, D4, I1, I2, I7).
- `scan-preview.test.tsx`: identity crops, single-sign page caching, whole-page fallback, and image retry (F2, D5).
- `roster-picker.test.tsx`: popover search focus, keyboard navigation, double-click selection, clear button, and disabled state (F5, F6, I6, I8).
- `scan-match-spot-check.test.tsx`: "Confirm all" spot-check dialog, stale-row counts, busy dedup, and error display (F11, F12, I6, I9, I10).
- `scan-match-duplicate-dialog.test.tsx`: duplicate student warning dialog on pick and Confirm, reassignment ordering, cancel behavior, and partial failure recovery (F7 to F9, I6, I10).
- `scan-match-flag-unflag.test.tsx`: Flag/Unflag flows, guarded-update conflicts, DB errors, and locking on Created or frozen batches (F10, I4, I10, C4).
- `scan-match-unconfirm.test.tsx`: Unconfirm on Validated rows, returning to Needs Attention, clearing confidence, and conflict/frozen checks (F4, I3, I7, C4).
- `scan-match-summary-finalize.test.tsx`: Review Summary (S7), leftover-exams lock warning, Finalize Progress Dialog (S8), and success/error transitions (F13 to F15, D4, D6, I6, I9, I10).
- `scan-match-access.test.tsx`: server-side `/manage` layout access checks for instructors, graders, students, view-as-student, and signed-out visitors (C2).
- `issue-1262-scan-progress.test.tsx`, `issue-1265-name-agreement.test.ts`, `issue-1265-match-review-ack.test.tsx`, `issue-1265-decision-writes.test.tsx`, `issue-1270-match-review.test.tsx`: existing platform regression unit tests kept passing with the redesigned UI (polling, name-mismatch acknowledgment, 200-student picker, errored-batch recovery).

End-to-end and database integration tests (`tests/e2e/`):

- `exam-scan-match-redesign.spec.ts`: 34 Playwright browser tests covering F1 to F16, D2, D3, D5, I1 to I10, C2, and C4.
- `exam-scan-review-data-db.spec.ts`: 3 integration tests running `lib/exam/scanReviewData.ts` directly against local Postgres with real RLS policies and triggers (D1, D2, D3).
- `exam-scan-review-ui.spec.ts`: existing Pawtograder Scan & Match browser regression suite (OCR progress polling, name-mismatch acknowledgment, `View scan` storage access, errored-batch recovery).
- `examScanFixture.ts` and `TestingUtils.ts`: shared fixtures for seeding isolated courses, users, exam templates, uploaded scan batches, and kicking `exam-async-worker`.
