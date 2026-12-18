# Pawtograder Exam Grader: Scan & Match redesign

This is our team's final interface project. It redesigns the Scan & Match screen in Pawtograder's Exam (Scan & OCR) workflow. The repository is a fork of the full Pawtograder platform, so the [root README](../../README.md) describes the platform as a whole. This file covers only our project.

**Team:** Liam Gilbert, Hairui Li, Maya Robie, Vy Truong, Zhile Wang

**Report:** [FinalSpecs.md](FinalSpecs.md) (requirements, states S0 to S8, architecture, and the client's revision notes)

**Project docs:** [Instructions.md](Instructions.md) (setup and run) · [Testing.md](Testing.md) (test guide and coverage) · [Changelog.md](Changelog.md) (changes since the spec)

## Problem and solution

Pawtograder lets instructors upload scanned paper exams. It reads each scan with OCR, suggests a roster student for it, and creates submissions for grading once an instructor confirms the matches. The existing Scan & Match screen is slow to use on hundreds of scans, and its actions are unclear enough that it is easy to assign an exam to the wrong student. Our prototype testing found the same problems: participants could not tell which elements were interactive, did not discover the bulk review, and lost track of which scans they had already reviewed.

Our redesign rebuilds the review screen on top of Pawtograder's backend, which we did not change. Each scan is sorted into one of five categories: Needs Attention, Confident, Validated, Flagged, or Created (the scan already has a submission, so its row is locked). The instructor can confirm a suggested student, search the roster by name or email to assign a different one, unconfirm a Validated match, or flag an unreadable scan. "Confirm all" confirms every Confident match after a spot-check dialog. The screen warns before a student ends up on two confirmed scans, shows how many scans have been reviewed, and lists the results in a summary before submissions are created. Arrow keys, Enter, F, R and Esc cover the common actions.

## Architecture overview

This section carries forward Part 3 of [FinalSpecs.md](FinalSpecs.md) and describes the screen as built. The last subsection lists what changed from that plan and why.

### Platform and technology stack

The screen is a page inside the existing Pawtograder web application, and it uses the platform's stack:

| Layer      | Choice                                                  |
| ---------- | ------------------------------------------------------- |
| Interface  | Next.js (App Router), React, TypeScript, Chakra UI      |
| Backend    | Supabase (PostgreSQL, auth, storage, Edge Functions)    |
| Tooling    | npm, ESLint, Prettier                                   |
| Unit tests | Jest (`tests/unit/`)                                    |
| E2E tests  | Playwright (`tests/e2e/`), run against a local Supabase |

The Pawtograder team asked for work they can merge as a pull request, which requires their stack. React and Next.js are built for components with one-way data flow, so we followed that design instead of working around it.

### Layers

The interface sits between the instructor and Pawtograder's backend, the application core. It turns clicks and keypresses into backend operations and turns backend data into what the instructor sees. Within the interface, the code is split into a Model, a Controller and a View:

| Layer                                  | Where                                                                                                                       | Responsible for                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application core (existing, unchanged) | Supabase tables `exam_scan_batches`, `exam_scanned_submissions`, `exam_scan_pages`; `supabase/functions/exam-async-worker/` | Stores scans and matches, runs OCR and suggests a student, and creates submissions when finalization is queued. Database triggers refuse match edits once a batch is finalizing. |
| Model                                  | `lib/exam/`                                                                                                                 | Domain rules with no rendering or events (categories, duplicates, progress, roster search, keyboard mapping), plus the one module that reads and writes the database.            |
| Controller                             | `hooks/`                                                                                                                    | The live state (scans, roster, selected scan, category filter, open dialog, rows with a write in progress) and the `ScanReviewActions` object the view calls.                    |
| View                                   | `exam/scans/page.tsx`, `exam/MatchReview.tsx`, `components/exam/`                                                           | Renders the state and turns clicks and keypresses into action calls.                                                                                                             |

The application core keeps the roster in `user_roles` joined with `profiles`, and the page images in the `exam-scans` storage bucket. The worker creates submissions after the `enqueue_exam_finalize` procedure queues them.

### Components

| Component                                         | Layer      | What it does                                                                                                                      |
| ------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `lib/exam/scanReview.ts`                          | Model      | Scan and roster types; `categorize` works out each scan's category from fields the backend already stores; review progress counts |
| `lib/exam/scanReviewData.ts`                      | Model      | Every database read and write. Each write applies only if the row still matches what the reviewer saw.                            |
| `lib/exam/scanDuplicates.ts`                      | Model      | Finds another confirmed scan that already has the chosen student                                                                  |
| `lib/exam/rosterSearch.ts`                        | Model      | Filters the roster by name or email, ignoring word order and accents                                                              |
| `lib/exam/scanShortcuts.ts`                       | Model      | Maps a keypress to an action, and ignores keys while the user is typing                                                           |
| `lib/exam/nameAgreement.ts` (existing)            | Model      | Compares the name read from the paper with a roster name                                                                          |
| `lib/exam/scanBatchStatus.ts` (existing)          | Model      | What each batch status means, for the batch list                                                                                  |
| `hooks/useScanReview.ts`                          | Controller | Holds the screen's state and exposes `ScanReviewActions`                                                                          |
| `hooks/useScanReviewShortcuts.ts`                 | Controller | One document-level key listener that calls the actions                                                                            |
| `hooks/useScanImages.ts`                          | Controller | Loads and signs scan page images, only once a row scrolls into view                                                               |
| `exam/scans/page.tsx`                             | View       | Page root: batch list and upload, renders `MatchReview` for the open batch                                                        |
| `exam/MatchReview.tsx`                            | View       | Connects the controller to the components                                                                                         |
| `ScanTable.tsx`, `ScanRow.tsx`                    | View       | The scan table, one row per exam, in state S3                                                                                     |
| `ScanCategoryBadge.tsx`, `ScanCategoryFilter.tsx` | View       | Category badge on each row and the filter above the table                                                                         |
| `SpotCheckDialog.tsx`                             | View       | "Confirm all" spot-check of Confident matches (S4)                                                                                |
| `RosterPicker.tsx`                                | View       | Searchable student picker (S5)                                                                                                    |
| `DuplicateStudentDialog.tsx`                      | View       | Duplicate warning with "Yes, move student" or No (S6)                                                                             |
| `ScanPreview.tsx`                                 | View       | Name and student ID crops in each row, and the full-page scan dialog                                                              |
| `ReviewSummary.tsx`                               | View       | Batch summary that replaces the table (S7)                                                                                        |
| `FinalizeProgressDialog.tsx`                      | View       | Finalization progress and results (S8)                                                                                            |

### Data flow

```mermaid
flowchart TD
    Instructor["Instructor (clicks, keyboard)"] --> View
    View -->|"renders state"| Instructor

    subgraph View["View (app/.../exam/ & components/exam/)"]
        Page["scans/page.tsx (batch list, upload)"] --> MatchReview["MatchReview.tsx"]
        MatchReview --> Components["ScanTable, ScanRow, RosterPicker, SpotCheckDialog, DuplicateStudentDialog, ScanPreview, ReviewSummary, FinalizeProgressDialog"]
    end

    subgraph Controller["Controller (hooks/)"]
        ReviewHook["useScanReview.ts (state, ScanReviewActions)"]
        ShortcutsHook["useScanReviewShortcuts.ts"]
        ImagesHook["useScanImages.ts"]
    end

    subgraph Model["Model (lib/exam/)"]
        Domain["scanReview.ts, scanDuplicates.ts, rosterSearch.ts, scanShortcuts.ts, nameAgreement.ts, scanBatchStatus.ts"]
        DataAccess["scanReviewData.ts (guarded queries & updates)"]
    end

    subgraph Backend["Application Core (Supabase, unchanged)"]
        DB["PostgreSQL tables + match-freeze triggers"]
        Worker["exam-async-worker (OCR, matching, submissions)"]
        DB --> Worker
    end

    View -->|"action calls"| Controller
    Controller -->|"state & callbacks as props"| View
    Controller -->|"domain rules & writes"| Model
    Model -->|"derived state & reloaded rows"| Controller
    DataAccess -->|"guarded SQL / RPCs"| DB
    DB -->|"rows & errors"| DataAccess
```

Data moves in one direction, and no layer skips another:

1. The controller passes state to the view.
2. The view reports what the instructor did by calling an action.
3. The controller asks the model to carry it out.
4. The controller stores the reloaded rows, and the new state re-renders the view.

The view never calls Supabase. Only the data-access module `lib/exam/scanReviewData.ts` does. While a batch is finalizing, the controller reloads its rows every four seconds, so the progress dialog follows the worker as it creates each submission.

For example, when the instructor presses Enter on a selected scan, `useScanReviewShortcuts` hears the key and `scanShortcuts.ts` resolves it to `confirm`. The listener calls `actions.confirm(id)` in `useScanReview`, which calls `confirmMatch` in `scanReviewData.ts`. That function sends an update that applies only if the student, the name read from the paper and the match status are unchanged since the row was shown. The hook reloads the rows, and the view re-renders with the scan under Validated and the progress counter one higher.

### Key design decisions

#### 1. Component-based MVC with one-way data flow

The backend already existed, so most of the complexity is in the interface. We follow React's one-way data flow but keep the Model, View and Controller in separate folders, because components on their own tend to mix concerns and would make the logic harder to test. The controller also reshapes backend data into what the view needs, such as categories and progress counts, much as a ViewModel would.

#### 2. Categories are calculated, not stored

`categorize` derives each scan's category from fields the backend already stores, so the backend needed no changes. A scan with a submission is Created, a confirmed scan is Validated, and a skipped scan is Flagged. A suggested scan is Confident only when its stored code says the SIS ID and name agree and the name on the paper names the suggested student and no other roster student. Everything else needs attention.

#### 3. Dialogs and popovers instead of new pages

The spot-check, the duplicate warning, the full-page scan and the finalization progress open as dialogs over the table. The roster picker is a popover in the row's Student column, and the "Confirm anyway" prompt opens inside the row. A reviewer working through hundreds of scans never loses their place. Only the review summary replaces the table, and Esc brings the table back.

#### 4. Event handling

One document-level keyboard listener handles every shortcut and ignores keys while the user types or while a dialog is open. A click inside the roster picker stops propagating, so it does not also select the row. Buttons for long actions such as "Confirm all" and finalization disable themselves until they finish, and each row is blocked while one of its actions is in flight, so a double click cannot run an action twice.

#### 5. Reusing Chakra UI components

Pawtograder's existing dialogs, popovers, tables and toasts keep the screen consistent with the rest of the platform, and they come with keyboard and screen reader support.

### Changes from the planned architecture

The layers and the data flow are as planned. These are the structural differences:

| Planned                                                      | Built                                                                                                                      | Why                                                                                                                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The keyboard listener in the controller maps keys to actions | The mapping is a pure function in the model (`scanShortcuts.ts`); the listener in `useScanReviewShortcuts.ts` only runs it | Every pause rule (typing, open dialogs, held keys, locked rows) can be unit tested without a browser                                                                                                               |
| A model module that tracks review progress                   | Progress is counted in `scanReview.ts`, next to the categories                                                             | Reviewed is defined by category (Validated, Flagged or Created), so the two belong together                                                                                                                        |
| No module for roster search                                  | New model module `rosterSearch.ts`                                                                                         | The client asked for search in place of the native dropdown over the whole roster                                                                                                                                  |
| Scan preview only on request                                 | New controller hook `useScanImages.ts` loads name and student ID crops for each row as it scrolls into view                | The client suggested showing the scanned regions in the row. Loading on scroll keeps a large batch from requesting every image at once.                                                                            |
| Roster search opens as a dialog                              | A popover in the row's Student column                                                                                      | The picker replaces the old dropdown in the same column, and the row with its scan crops stays visible while the instructor searches                                                                               |
| The row shows the confidence value                           | The row component receives a view of the scan with no confidence field                                                     | The stored value is a reason code, not a percentage, and the client asked us not to show it. Removing the field means a later change cannot display it by accident.                                                |
| Four categories                                              | Five, with Created, and Confident needs the roster as well as the stored code                                              | The backend has five match states, and rows with a submission cannot be changed. Two roster students can share the name the worker read, so the code alone cannot tell whether a match is safe to confirm in bulk. |
| Writes as plain updates                                      | Every write in `scanReviewData.ts` applies only if the row is unchanged since it was shown                                 | Other graders and the worker change the same rows. A plain update could overwrite their change, or confirm a match nobody looked at.                                                                               |

## Repository structure

The repository is a fork of the whole platform. These are the parts that matter for this project:

| Path                                                              | What lives there                                                                                                                                                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/course/[course_id]/manage/assignments/[assignment_id]/exam/` | The Exam (Scan & OCR) pages. `scans/page.tsx` is the Scan & Match step and `MatchReview.tsx` is our review screen. `template/` and `RegionEditor.tsx` belong to the template step, which we did not change. |
| `components/exam/`                                                | Our view components (see Components above). `QuestionTreeEditor.tsx` belongs to the platform.                                                                                                               |
| `components/ui/`                                                  | The platform's Chakra UI wrappers, such as dialogs, popovers and toasts                                                                                                                                     |
| `hooks/`                                                          | Our controller hooks `useScanReview.ts`, `useScanReviewShortcuts.ts` and `useScanImages.ts`, among the platform's other hooks                                                                               |
| `lib/exam/`                                                       | The model: our scan review modules and the platform's existing exam code, such as `nameAgreement.ts` and `pdfGenerate.ts`                                                                                   |
| `supabase/migrations/`                                            | The database schema, the triggers that lock finalized batches, and the `enqueue_exam_finalize` procedure. We did not change them.                                                                           |
| `supabase/functions/exam-async-worker/`                           | The background worker that runs OCR, suggests matches and creates submissions                                                                                                                               |
| `utils/supabase/`                                                 | Supabase clients and the generated database types                                                                                                                                                           |
| `tests/unit/`, `tests/e2e/`                                       | Jest and Playwright tests (see Tests below)                                                                                                                                                                 |
| `scripts/`                                                        | Database seeding, including the exam scenarios in `scripts/examTemplates.ts`                                                                                                                                |
| `docs/exam-grader/`                                               | This README, setup guide (`Instructions.md`), test guide (`Testing.md`), requirements changelog (`Changelog.md`), and the report (`FinalSpecs.md`)                                                          |

## Build and run

See [Instructions.md](Instructions.md) for the complete clean-clone setup guide (including local Supabase, Edge Functions, seeding, and known issues).

In short, you need Node.js v22 (we suggest [nvm](https://github.com/nvm-sh/nvm)) and Docker for local Supabase:

```bash
git clone https://github.com/mrobie8/pawtograder-platform.git
cd pawtograder-platform
npm install
npx supabase start -x logflare,vector
npm run seed
npm run dev
```

In dev mode, the app runs at `http://localhost:3000` (after setting up `.env.local` and starting `npx supabase functions serve --env-file .env.local` as shown in [Instructions.md](Instructions.md)). Seeded users have the password `change-it`, and with `ENABLE_SIGNUPS=true` an email containing "instructor" gets the instructor role.

To reach the screen, sign in as an instructor, open **Micro Test Class**, open **Midterm Exam 2** from Manage Assignments, open its Exam (Scan & OCR) page, then open the "2. Scan & Match" step.

Other commands:

```bash
npm run build       # production build
npm run lint        # ESLint and Prettier check
```

## Tests

See [Testing.md](Testing.md) for the full requirement-by-requirement coverage matrix and manual checks.

Unit tests (Jest) run without a database (22 test files, 274 tests, 93.97% line coverage across our 21 Scan & Match source files):

```bash
npx jest "scan-match|exam-scan|exam-roster|roster-picker|scan-preview|use-scan-review|issue-1262|issue-1265|issue-1270"
npx jest tests/unit/exam-scan-match-categories.test.ts       # one file
```

End-to-end tests (Playwright) need a local Supabase and built app running (see [Instructions.md](Instructions.md)):

```bash
BASE_URL=http://localhost:3001 npx playwright test --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts tests/e2e/exam-scan-review-data-db.spec.ts
```

Each test names the requirement it checks from the report, such as F7 or I9.

### Unit tests (`tests/unit/`)

| File                                   | Covers                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `scan-match-batches.test.tsx`          | Scan batch status labels, batch list rendering, empty state, missing template, and load error retry (F1)                       |
| `exam-scan-match-categories.test.ts`   | Review categories, category counts, progress counter, which scans "Confirm all" includes (I1, I3, I7)                          |
| `exam-scan-match-duplicates.test.ts`   | Duplicate detection and reassignment (F7 to F9)                                                                                |
| `exam-roster-search.test.ts`           | Roster search by name or email                                                                                                 |
| `exam-scan-shortcuts.test.ts`          | Keyboard shortcut mapping, including Enter unconfirming a Validated scan, and that keys are ignored while typing (F16, I5, I6) |
| `use-scan-review-shortcuts.test.tsx`   | Document-level keyboard listener dispatch and input/button/dialog target guards (F16, I5, I6)                                  |
| `exam-scan-review-data.test.ts`        | Data-access layer: loading, guarded writes, bulk confirm, finalize (D1, D2, C3)                                                |
| `use-scan-review.test.tsx`             | Controller hook: selection, category filter, progress, Confirm all                                                             |
| `scan-match-review-view.test.tsx`      | Scan table: category badges, progress counter, selection highlight, no confidence shown (I1, I2, I7, D4)                       |
| `scan-preview.test.tsx`                | Name and student ID crops, the whole-page fallback, and Retry when an image fails to load (D5)                                 |
| `roster-picker.test.tsx`               | Opening the roster picker, moving through it, and picking a student (F5, F6)                                                   |
| `scan-match-spot-check.test.tsx`       | Spot-check dialog: opening, confirming or cancelling, while saving, on failure (F11, F12, I9, I10)                             |
| `scan-match-duplicate-dialog.test.tsx` | Duplicate warning dialog on pick and Confirm, reassignment order, cancel, and error handling (F7 to F9, I6, I10)               |
| `scan-match-flag-unflag.test.tsx`      | Flag and unflag, write conflicts, locked scans and finalizing batches (F10, C4, I4)                                            |
| `scan-match-unconfirm.test.tsx`        | Unconfirm on Validated scans: back to Needs Attention, write conflicts, finalizing batches                                     |
| `scan-match-summary-finalize.test.tsx` | Review summary, finalize progress dialog, and finalization results (F13 to F15, D6)                                            |
| `scan-match-access.test.tsx`           | Only course staff can reach the Scan & Match route (C2)                                                                        |

### End-to-end tests (`tests/e2e/`)

| File                               | Covers                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `exam-scan-match-redesign.spec.ts` | 34 browser tests covering interface flows across F1 to F16, D2, D3, D5, I1 to I10, C2, and C4 (no fixme) |
| `exam-scan-review-data-db.spec.ts` | 3 integration tests against the real database, with row-level security and triggers applied (D1, D2, D3) |

We also reuse the platform's existing scan-review tests and fixtures, such as `tests/e2e/examScanFixture.ts` and `tests/e2e/exam-scan-review-ui.spec.ts`.

## Workflow

We work in this fork and open pull requests against the upstream Pawtograder repository for review (requirement C5).
