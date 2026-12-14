# PawtoGrader Exam Grader: Scan & Match redesign

This is our team's final interface project. It redesigns the Scan & Match screen in PawtoGrader's Exam (Scan & OCR) workflow. The repository is a fork of the full PawtoGrader platform, so the [root README](../../README.md) describes the platform as a whole. This file covers only our project.

**Team:** Liam Gilbert, Hairui Li, Maya Robie, Vy Truong, Zhile Wang

**Report:** [FINALSPECS.md](FINALSPECS.md) (requirements, states S0 to S8, architecture, and the client's revision notes)

## Project description

PawtoGrader lets instructors upload scanned paper exams. It reads each scan with OCR, suggests a roster student for it, and creates submissions for grading once an instructor confirms the matches. The existing Scan & Match interface is slow to use on hundreds of scans, and it is easy to assign an exam to the wrong student.

Our redesign keeps PawtoGrader's backend unchanged and rebuilds the review screen so instructors can:

- see each scan in one of four categories: Needs Attention, Confident, Validated, or Flagged
- confirm a suggested match, or search the roster by name or email and assign a different student
- unconfirm a Validated match, which sends the scan back to Needs Attention for another look
- get a warning before assigning a student who is already matched to another confirmed scan
- flag unreadable scans so they are left out of submission creation
- confirm all confident matches at once after a spot-check dialog
- follow review progress, read a batch summary, and finalize submissions
- do the common actions from the keyboard (arrow keys, Enter, F, R, Esc)

The screen's states are S0 to S8 in the state diagram in the report. The requirements (F1 to F16, D1 to D6, I1 to I10, C1 to C5) are also in the report.

## Technology stack

| Layer      | Choice                                                  |
| ---------- | ------------------------------------------------------- |
| Interface  | Next.js (App Router), React, TypeScript, Chakra UI      |
| Backend    | Supabase (PostgreSQL, auth, storage, Edge Functions)    |
| Tooling    | npm, ESLint, Prettier                                   |
| Unit tests | Jest (`tests/unit/`)                                    |
| E2E tests  | Playwright (`tests/e2e/`), run against a local Supabase |

We use the platform's stack so the work can be merged upstream as a pull request.

## Architecture

The screen has a Model, a Controller and a View, built on PawtoGrader's backend, which we did not change. Data moves in one direction. The controller passes state to the view, and the view reports what the instructor did by calling an action. The controller asks the model to carry it out, and the reloaded state re-renders the view. The view never calls Supabase. Only the data-access module `lib/exam/scanReviewData.ts` does. Part 3 of [FINALSPECS.md](FINALSPECS.md) explains why we chose this structure.

### Layers

| Layer                                  | Where                                                                                                                       | Responsible for                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application core (existing, unchanged) | Supabase tables `exam_scan_batches`, `exam_scanned_submissions`, `exam_scan_pages`; `supabase/functions/exam-async-worker/` | Stores scans and matches, runs OCR and suggests a student, and creates submissions when finalization is queued. Database triggers refuse match edits once a batch is finalizing. |
| Model                                  | `lib/exam/`                                                                                                                 | Domain rules with no rendering or events (categories, duplicates, progress, roster search, keyboard mapping), plus the one module that reads and writes the database.            |
| Controller                             | `hooks/`                                                                                                                    | The live state (scans, roster, selected scan, category filter, open dialog, rows with a write in progress) and the `ScanReviewActions` object the view calls.                    |
| View                                   | `exam/scans/page.tsx`, `exam/MatchReview.tsx`, `components/exam/`                                                           | Renders the state and turns clicks and keypresses into action calls.                                                                                                             |

### Components

| Component                                         | Layer      | What it does                                                                                                                      |
| ------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `lib/exam/scanReview.ts`                          | Model      | Scan and roster types; `categorize` works out each scan's category from fields the backend already stores; review progress counts |
| `lib/exam/scanReviewData.ts`                      | Model      | Every database read and write. Each write applies only if the row still matches what the reviewer saw.                            |
| `lib/exam/scanDuplicates.ts`                      | Model      | Finds another confirmed scan that already has the chosen student                                                                  |
| `lib/exam/rosterSearch.ts`                        | Model      | Filters the roster by name or email, ignoring word order and accents                                                              |
| `lib/exam/scanShortcuts.ts`                       | Model      | Maps a keypress to an action, and ignores keys while the user is typing                                                           |
| `hooks/useScanReview.ts`                          | Controller | Holds the screen's state and exposes `ScanReviewActions`                                                                          |
| `hooks/useScanReviewShortcuts.ts`                 | Controller | One document-level key listener that calls the actions                                                                            |
| `hooks/useScanImages.ts`                          | Controller | Loads and signs scan page images, only once a row scrolls into view                                                               |
| `exam/scans/page.tsx`                             | View       | Page root: batch list and upload, renders `MatchReview` for the open batch                                                        |
| `exam/MatchReview.tsx`                            | View       | Connects the controller to the components                                                                                         |
| `ScanTable.tsx`, `ScanRow.tsx`                    | View       | The scan table, one row per exam, in state S3                                                                                     |
| `ScanCategoryBadge.tsx`, `ScanCategoryFilter.tsx` | View       | Category badge on each row and the filter above the table                                                                         |
| `SpotCheckDialog.tsx`                             | View       | "Confirm all" spot-check of Confident matches (S4)                                                                                |
| `RosterPicker.tsx`                                | View       | Searchable student picker (S5)                                                                                                    |
| `DuplicateStudentDialog.tsx`                      | View       | Duplicate warning with Reassign or Cancel (S6)                                                                                    |
| `ScanPreview.tsx`                                 | View       | Name and student ID crops in each row, and the full-page scan dialog                                                              |
| `ReviewSummary.tsx`                               | View       | Batch summary that replaces the table (S7)                                                                                        |
| `FinalizeProgressDialog.tsx`                      | View       | Finalization progress and results (S8)                                                                                            |

### Example: confirming a scan with Enter

`useScanReviewShortcuts` hears Enter, and `scanShortcuts.ts` resolves it to `confirm`. The listener calls `actions.confirm(id)` in `useScanReview`, which calls `confirmMatch` in `scanReviewData.ts`. That function sends an update that applies only if the student, the name read from the paper and the match status are unchanged since the row was shown. The hook reloads the rows, and the view re-renders with the scan under Validated and the progress counter one higher.

## Build and run

You need Node.js v22 (we suggest [nvm](https://github.com/nvm-sh/nvm)).

```bash
git clone https://github.com/mrobie8/pawtograder-platform.git
cd pawtograder-platform
npm install
cp .env.local.staging .env.local   # then fill in your own values
npm run dev
```

The app runs at `https://localhost:3000`. It uses a self-signed certificate, so click through the browser warning.

Signups are disabled on staging, so the staging backend is enough only if you already have an account there. To work on Scan & Match with seeded data, run a local Supabase instead. [AGENTS.md](../../AGENTS.md) has the setup and seeding steps. Seeded users have the password `change-it`, and an email containing "instructor" gets the instructor role.

To reach the screen, sign in as an instructor, open an assignment from the Assignments page, open its Exam (Scan & OCR) page, then open the "2. Scan & Match" step.

Other commands:

```bash
npm run build       # production build
npm run lint        # ESLint and Prettier check
```

## Tests

Unit tests (Jest) run without a database:

```bash
npm test                                                     # all unit tests
npx jest tests/unit/exam-scan-match-categories.test.ts       # one file
```

End-to-end tests (Playwright) need a local Supabase running. See [AGENTS.md](../../AGENTS.md) for the environment variables they expect.

```bash
npx playwright test tests/e2e/exam-scan-match-redesign.spec.ts
```

Each test names the requirement it checks from the report, such as F7 or I9.

### Unit tests (`tests/unit/`)

| File                                   | Covers                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `exam-scan-match-categories.test.ts`   | Review categories, category counts, progress counter, which scans "Confirm all" includes (I1, I3, I7)    |
| `exam-scan-match-duplicates.test.ts`   | Duplicate detection and reassignment (F7 to F9)                                                          |
| `exam-roster-search.test.ts`           | Roster search by name or email                                                                           |
| `exam-scan-shortcuts.test.ts`          | Keyboard shortcut mapping, and that keys are ignored while typing (F16, I5, I6)                          |
| `exam-scan-review-data.test.ts`        | Data-access layer: loading, guarded writes, bulk confirm, finalize (D1, D2, C3)                          |
| `use-scan-review.test.tsx`             | Controller hook: selection, category filter, progress, Confirm all                                       |
| `scan-match-review-view.test.tsx`      | Scan table: category badges, progress counter, selection highlight, no confidence shown (I1, I2, I7, D4) |
| `roster-picker.test.tsx`               | Opening the roster picker, moving through it, and picking a student (F5, F6)                             |
| `scan-match-spot-check.test.tsx`       | Spot-check dialog: opening, confirming or cancelling, while saving, on failure (F11, F12, I9, I10)       |
| `scan-match-flag-unflag.test.tsx`      | Flag and unflag, write conflicts, locked scans and finalizing batches (F10, C4, I4)                      |
| `scan-match-unconfirm.test.tsx`        | Unconfirm on Validated scans: back to Needs Attention, write conflicts, finalizing batches               |
| `scan-match-summary-finalize.test.tsx` | Review summary, finalize progress dialog, and finalization results (F13 to F15, D6)                      |
| `scan-match-access.test.tsx`           | Only course staff can reach the Scan & Match route (C2)                                                  |

### End-to-end tests (`tests/e2e/`)

| File                               | Covers                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `exam-scan-match-redesign.spec.ts` | Interface flows on the real screen (F1 to F16, I2 to I10, C4, D2, D5)                                  |
| `exam-scan-review-data-db.spec.ts` | The data-access layer against the real database, with row-level security and triggers applied (D1, D2) |

Seven tests in `exam-scan-match-redesign.spec.ts` are still `test.fixme` and show up as skipped: F1, F4, C2, C4, I4, I6 and I9. Some of these are already covered by the unit tests above.

We also reuse the platform's existing scan-review tests and fixtures, such as `tests/e2e/examScanFixture.ts` and `tests/e2e/exam-scan-review-ui.spec.ts`.

## Workflow

We work in this fork and open pull requests against the upstream PawtoGrader repository for review (requirement C5).
