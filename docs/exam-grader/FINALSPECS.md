# PawtoGrader Exam Grader

**Team Members:** Liam Gilbert, Hairui Li, Maya Robie, Vy Truong, Zhile Wang

---

# Part 1 — Updated Project Description

## Problem

PawtoGrader is a course-management and grading platform that allows instructors and course staff to manage assignments, exams, and student submissions. For paper-based exams, instructors can upload scanned exam documents, which PawtoGrader processes using optical character recognition (OCR) to identify students and associate their exams with the course roster.

Although PawtoGrader already supports this process, its existing Scan & Match interface is difficult to use efficiently, particularly when instructors need to review hundreds of scanned exams. Some scans are matched to students with high confidence, while others contain unreadable handwriting, incorrect names, or ambiguous student information. Instructors must verify these matches before creating submissions for grading. Reviewing each scan individually can be time-consuming, and unclear interface actions increase the risk of assigning an exam to the wrong student.

Our initial prototype testing revealed several usability issues, including unclear interactive elements, difficulty discovering bulk-review functionality, and uncertainty about which scans had already been reviewed. These findings helped us identify opportunities to improve the existing interface.

## Solution

Our team will redesign the Scan & Match interface within PawtoGrader's existing Exam (Scan & OCR) workflow. Rather than developing a new grading system, we will build upon PawtoGrader's existing backend functionality, which already handles exam scanning, OCR, automatic student matching, and submission creation.

The redesigned interface will allow instructors to review automatically generated matches, correct incorrect assignments, flag problematic scans, and finalize reviewed exams for grading.

The interface will organize scans into four categories: Needs Attention, Confident, Validated, and Flagged. This organization will help instructors identify which scans require manual intervention and which have already been reviewed.

Each scan will display its detected student information, suggested roster match, and matching confidence. Instructors will be able to inspect the scanned exam, search the course roster by student name or ID, and select the correct student.

To improve efficiency, the interface will support keyboard shortcuts for common actions, including navigating between scans, confirming matches, searching the roster, and flagging scans. A bulk-confirmation feature will allow instructors to review confident matches in a spot-check dialog before confirming them together.

The interface will also include safeguards against incorrect assignments. For example, if an instructor selects a student already associated with another confirmed scan, a duplicate warning will appear. Before finalization, a review summary will display the results of the matching process.

Our original project proposal included both defining exam regions and reviewing scanned exam matches. After evaluating the prototype feedback and the remaining implementation timeline, we narrowed our scope to the Scan & Match workflow. This allows us to focus on improving one complete user experience while integrating with PawtoGrader's existing infrastructure.

## Task Analysis

The primary users of our interface are instructors and course staff responsible for processing scanned paper exams.

Using the redesigned interface, users will be able to:

1. Navigate from an assignment to its Scan & Match page and open an uploaded scan batch.
2. View scanned exams, detected student information, suggested matches, and confidence values.
3. Identify scans requiring attention and navigate between scans using mouse or keyboard controls.
4. Confirm automatically suggested student matches.
5. Search the course roster by student name or ID and manually assign the correct student.
6. Resolve duplicate student matches using a warning dialog.
7. Flag unreadable or otherwise problematic scans for later attention.
8. Review and confirm confident matches in bulk using a spot-check dialog.
9. Monitor review progress and distinguish validated scans from unresolved scans.
10. Review a batch summary and initiate submission creation for eligible scans.

---

# Part 2 — Finalized State Diagram

**Draw.io Link:**  
https://drive.google.com/file/d/1O-mkAglZPqzM3lODJ0HNzL2yOldVwqa9/view?usp=sharing

The finalized state diagram is included in the original PDF on page 4.

## Significant Changes from Previous Version

Our updated event workflow reflects both the feedback from in-class testing and the functionality that already exists on Pawtograder’s temporary frontend for this feature.

To match the existing interface, we renamed and restructured the early states (Assignments Page, Assignment Home Page, and Exam (Scan & OCR) Page). We also merged the separate Scan Batches List and Review Scan Batch states into a single Scan & Match Page, where each batch expands to show its scans when the user clicks "Process (OCR + match)." This merge reflects the current setup of the temporary frontend.

Navigation back to previous pages is now part of the workflow, which our original diagram left out.

Testing showed that no one found the spot-check through the "Confident" category name, so it now opens from an explicit "Confirm all" button and is simplified to a single Yes/No confirmation.

Similarly, the separate roster search dialog became a dropdown in the scan's "Student" column, opened with R instead of C, which keeps users in context and matches the existing table layout.

The Duplicate Warning now lets users reassign a student directly, where confirming moves the match to the current scan and clears the earlier one, instead of forcing them to pick someone else or flag the scan.

Finally, the end of the workflow now uses the platform's language of creating and finalizing submissions, and a finished batch is tagged "Submissions created."

We also narrowed our scope to this workflow alone, dropping the region-assignment task, so we have time to implement these changes thoroughly.

## Descriptions of Each State

### S0 — Assignments Page

The course's list of assignments, showing each one's title, release date, and due date. The user clicks an assignment's name to open its home page.

### S1 — Assignment Home Page

The home page for the selected assignment. From here the user opens the exam's Scan & OCR page, or clicks "Manage Assignments" to return to the Assignments Page.

### S2 — Exam (Scan & OCR) Page

The page for the assignment's exam template and scanning setup. The user opens the "2. Scan & Match" step to review uploaded scans, or clicks "Assignment Home" to return to the assignment's home page.

### S3 — Scan & Match Page

The main review screen, listing the scan batches uploaded for this assignment.

Clicking "Process (OCR + match)" under a batch expands that batch's list of scans and collapses the one currently open.

Each scan row shows its status, its confidence, and the student it is matched to in the "Student" column. The counter shows how many scans have been reviewed.

The user can:

- Select a scan with the arrow keys or by clicking its row.
- Confirm it with Enter.
- Flag it with F.
- Open the student roster with R or the "Student" dropdown.
- Confirm all confident matches at once.
- Create submissions once review is done.

When finalization finishes, the batch is tagged "Submissions created."

### S4 — Spot-check

A dialog that opens from "Confirm all" and shows the confident matches made by the platform so the user can check them before confirming.

- "Yes" or Enter confirms all confident matches.
- "No" or Esc closes the dialog without changes.

### S5 — Search Student Roster

A dropdown under the selected scan's "Student" column, listing the students on the course roster.

Typing a name or ID filters the list, and the arrow keys or a click select a student.

Enter or a double-click sets that student as the scan's match, and Esc closes the list.

### S6 — Duplicate Warning

A dialog shown when the chosen student is already matched to a confirmed scan.

- "Yes" or Enter moves the student to this scan and clears the other scan's "Student" value.
- "No" or Esc returns to the roster list so the user can pick someone else.

### S7 — Review Summary Page

A summary of each scan in the batch, showing its matched student or whether it has been flagged.

The user can click "Finalize N submission(s)" to continue, or click "Back to review" or press Esc to return to the Scan & Match Page.

### S8 — Finalizing Submissions

A progress dialog shown while the batch's submissions are being created.

- On success, the user returns to the Scan & Match Page and the batch is tagged "Submissions created."
- On failure, the user returns to the Review Summary Page with an error.

---

# Part 3 — Architecture Overview

## Platform and Technology Stack

Our interface runs in a web browser as a page inside the existing PawtoGrader web application.

Because our project redesigns a screen inside a platform already in use, we adopt PawtoGrader's existing stack:

- **Next.js with the App Router:** Application framework.
- **React:** User interface.
- **TypeScript:** Programming language for the interface.
- **Chakra UI:** UI components.
- **npm:** Package management.
- **ESLint and Prettier:** Code quality and formatting.
- **Supabase:** Backend, including PostgreSQL, authentication, file storage, and Edge Functions.
- **Jest:** Unit testing.
- **Playwright:** End-to-end testing.

The PawtoGrader team owns the backend, which we will use without modification.

This stack is appropriate because the Pawtograder team asked that our work be mergeable as a pull request, which requires matching their existing stack.

Second, tools are tied to specific architectures, so we should use the architecture the tool is built for instead of working around it.

Since React and Next.js are built for a component-based, unidirectional design, we adopt that design.

Finally, it closely matches the GUI Builder toolset our team is already familiar with.

## Major Components

Our system separates into an interface, the Scan & Match screen we are building, and an application core, PawtoGrader's existing backend.

The interface acts as a mediator between the instructors and the application core. It turns input such as clicks and keypresses into backend operations, and it turns backend data into visual output.

Within the interface, we separate concerns into Model, View, and Controller roles.

### Application Core (Existing, Unchanged)

The Supabase database stores the data this workflow depends on:

- `exam_scan_batches`: One row per uploaded PDF.
- `exam_scanned_submissions`: One row per student exam, with the detected name and SIS ID, the matched student, the confidence, and the match status (unmatched, suggested, confirmed, or skipped).
- `exam_scan_pages` and the `exam-scans` storage bucket: The scanned page images.
- `user_rules` joined with `profiles`: The course roster.

A background worker (`supabase/functions/exam-async-worker`) performs OCR, suggests matches, and creates submissions when the procedure `enqueue_exam_finalize` is called.

Database triggers enforce rules that the interface must follow, such as rejecting match edits once a batch is finalizing.

### Model (`lib/exam/`)

The data types and domain logic, independent of rendering and events.

We reuse the existing:

- `nameAgreement.ts` (name comparison).
- `scanBatchStatus.ts` (batch status meanings).

We add modules that:

- Categorize scans.
- Detect duplicate students.
- Track review progress.
- Provide a single data-access layer that handles all communication with the application core.

### Controller (`hooks/`)

New hooks own the live state:

- The scans.
- The selected scan.
- The open dialog.

They expose an actions object as the seam between View and Controller.

A document-level listener maps keyboard events to those actions.

### View

The view renders state and reports user intent through actions, and it never modifies the model directly.

Its view hierarchy is rooted at the existing Scan & Match page (`exam/scans/page.tsx`), which renders `MatchReview.tsx` for the open batch.

We will rewrite `MatchReview.tsx` around new components in `components/exam`.

| View Element                    | State |
| ------------------------------- | ----- |
| Categorized scan table and rows | S3    |
| Scan preview                    | S3    |
| Roster Search                   | S5    |
| Spot-check dialog               | S4    |
| Duplicate warning dialog        | S6    |
| Review summary                  | S7    |
| Finalization progress dialog    | S8    |

## Component Relationships and Data Flow

The component relationships diagram is included in the original PDF on page 9.

Data flows in one direction:

1. State is passed to the view.
2. The view reports events as actions.
3. The controller calls the model.
4. The resulting new state re-renders the view.

No layer skips another.

In particular, the view never calls the backend, and only the model's data-access layer communicates with the application core.

For example, when the instructor presses Enter on a selected scan, the keyboard listener calls the controller's confirm action. The model sends a guarded update, which applies only if the row is unchanged since it was shown. The controller then stores the reloaded rows, and the view rerenders with that scan moved to Validated and the progress counter updated.

## Key Design Decisions

### 1. Component-Based MVC with One-Way Data Flow

Our backend already exists, so most of our complexity is in the interface.

React is built around components with unidirectional data flow, so we will follow that.

We still keep the Model, View, and Controller in separate folders, because components on their own tend to mix concerns, which would make our logic harder to test.

The controller also reshapes backend data into what the view needs, such as categories and progress counts, similar to a ViewModel.

### 2. Categories Are Calculated, Not Stored

Each scan's category comes from fields the backend already provides, so no backend changes are needed:

- **Validated:** The match is confirmed.
- **Flagged:** The scan was skipped, pending confirmation from the team.
- **Confident:** The match is suggested, the SIS ID and name both agree, and the names match.
- **Needs Attention:** Everything else.

### 3. Dialogs Instead of New Pages

Spot check, roster search, duplicate warning, etc. all open on top of the scan list.

That way, a reviewer working through hundreds of scans never loses their place.

Only the review summary replaces the table, and Esc brings the table back.

### 4. Event Handling Choices

**a. One keyboard listener in the controller handles every shortcut.**

It ignores keys while the user is typing in the roster search.

**b. Stopping event propagation.**

A click on the student dropdown doesn't also bubble up and select its row.

**c. Disabling buttons during long actions.**

"Confirm all" and "Finalize" disable themselves until they finish so a double click can't run it twice.

### 5. Reusing Chakra UI Components

Using PawtoGrader's existing dialogs, tables, and toasts keeps our screen consistent with the rest of the platform, and those components come with keyboard and screen-reader support built in.

---

# Part 4 — System Requirements

The following requirements define the expected behavior of the redesigned PawtoGrader Scan & Match interface.

## 4.1 Functional Requirements

### F1 — Display Scan Batches

**Requirement:** When an instructor opens an exam's Scan & Match page, the interface displays all available scan batches and their current processing statuses.

**Priority:** Must-have

**Testability:** End-to-end test — Open an exam with existing scan batches and verify that each batch and its corresponding status is displayed.

### F2 — Display Scanned Exams

**Requirement:** When an instructor opens a batch ready for review, the interface displays its scanned exams, detected student information, suggested student matches, and available confidence values.

**Priority:** Must-have

**Testability:** End-to-end test — Open a processed scan batch and verify that each scan displays the correct information.

### F3 — Select a Scan

**Requirement:** When an instructor selects a scan from the list, the interface displays its details and available review actions.

**Priority:** Must-have

**Testability:** End-to-end test — Select a scan and verify that its information and actions become visible.

### F4 — Confirm a Student Match

**Requirement:** When an instructor confirms a suggested student match, the scan moves to the Validated category and the review progress counter updates.

**Priority:** Must-have

**Testability:** End-to-end test — Confirm a suggested match and verify that its category changes and the progress counter increases.

### F5 — Search the Student Roster

**Requirement:** When an instructor opens the student roster search and enters a student name or ID, the interface displays matching students from the current course.

**Priority:** Must-have

**Testability:** End-to-end test — Search for a known student by name and ID and verify that the correct results appear.

### F6 — Manually Assign a Student

**Requirement:** When an instructor selects an eligible student from the roster search results, that student becomes the assigned match for the selected scan.

**Priority:** Must-have

**Testability:** End-to-end test — Select a student from the roster and verify that the scan displays the updated match.

### F7 — Detect Duplicate Matches

**Requirement:** When an instructor attempts to assign a student who is already associated with another confirmed scan, the interface displays a duplicate warning before applying the change.

**Priority:** Must-have

**Testability:** End-to-end test — Attempt to assign the same student to two scans and verify that a duplicate warning appears.

### F8 — Resolve Duplicate Matches

**Requirement:** When an instructor confirms reassignment in the duplicate warning dialog, the selected scan receives the student assignment and the conflicting scan's previous assignment is cleared.

**Priority:** Must-have

**Testability:** End-to-end test — Confirm a duplicate reassignment and verify that the selected scan receives the student and the conflicting scan no longer has that assignment.

### F9 — Cancel Duplicate Reassignment

**Requirement:** When an instructor cancels a duplicate warning, no student assignments are changed.

**Priority:** Must-have

**Testability:** End-to-end test — Cancel a duplicate reassignment and verify that both scans retain their original assignments.

### F10 — Flag a Scan

**Requirement:** When an instructor flags a scan, it moves to the Flagged category and is excluded from submission creation until the issue is resolved.

**Priority:** Must-have

**Testability:** End-to-end test — Flag a scan and verify that its status changes and it is not included in submission creation.

### F11 — Bulk Confirmation Spot-Check

**Requirement:** When an instructor selects Confirm All for confident matches, the interface displays a spot-check dialog before applying the bulk confirmation.

**Priority:** Must-have

**Testability:** End-to-end test — Select Confirm All and verify that the spot-check dialog appears without immediately changing any matches.

### F12 — Confirm or Cancel Bulk Confirmation

**Requirement:** When an instructor accepts the spot-check dialog, all eligible confident matches are confirmed. When the instructor cancels, no matches are changed.

**Priority:** Must-have

**Testability:** End-to-end test — Test both accepting and canceling the spot-check dialog and verify the resulting match statuses.

### F13 — Display Review Summary

**Requirement:** When an instructor opens the review summary, the interface displays each scan's assigned student or flagged status.

**Priority:** Must-have

**Testability:** End-to-end test — Open the review summary for a batch containing validated and flagged scans and verify that all scans are represented accurately.

### F14 — Finalize Reviewed Scans

**Requirement:** When an instructor initiates finalization for an eligible batch, the interface requests submission creation through PawtoGrader's existing backend and displays the processing status.

**Priority:** Must-have

**Testability:** End-to-end test — Finalize a reviewed batch and verify that submission creation is initiated and its progress is displayed.

### F15 — Display Finalization Results

**Requirement:** When submission creation succeeds, the interface displays a Submissions Created status. When submission creation fails, the interface displays an error and allows the instructor to return to the review summary.

**Priority:** Must-have

**Testability:** End-to-end test — Simulate successful and failed finalization operations and verify the corresponding interface responses.

### F16 — Keyboard Shortcuts

**Requirement:** When an instructor uses a supported keyboard shortcut, the interface performs the corresponding action on the currently selected scan or dialog.

**Priority:** Should-have

**Testability:** End-to-end test — Simulate keyboard shortcuts for scan navigation, match confirmation, flagging, and roster search and verify that each action executes correctly.

---

## 4.2 Data Requirements

### D1 — Retrieve Scan Data

**Requirement:** When a scan batch is opened, the interface retrieves its scanned exam records and associated student match information from PawtoGrader's existing backend.

**Priority:** Must-have

**Testability:** Integration test — Load a batch containing known scan records and verify that the displayed information matches the backend data.

### D2 — Persist Review Decisions

**Requirement:** When an instructor successfully confirms, changes, or flags a scan, the updated review information remains saved after the page is refreshed.

**Priority:** Must-have

**Testability:** End-to-end test — Modify a scan, refresh the page, and verify that the updated information remains unchanged.

### D3 — Retrieve Course Roster

**Requirement:** When an instructor opens the student roster search, the interface retrieves student records associated with the currently selected course.

**Priority:** Must-have

**Testability:** Integration test — Search the roster and verify that students from unrelated courses do not appear.

### D4 — Display Match Confidence

**Requirement:** When confidence information is available for a scan, the interface displays the corresponding confidence value without modifying the underlying data.

**Priority:** Must-have

**Testability:** Unit test — Provide a scan with a known confidence value and verify that the displayed value is correct.

### D5 — Retrieve Scanned Images

**Requirement:** When an instructor requests a scan preview, the interface displays the associated scanned exam image or an error message if the image cannot be retrieved.

**Priority:** Must-have

**Testability:** End-to-end test — Open a valid scan preview and simulate an unavailable image to verify both outcomes.

### D6 — Retrieve Finalization Status

**Requirement:** When submission creation is initiated, the interface retrieves the updated batch processing status and displays the result.

**Priority:** Must-have

**Testability:** Integration test — Simulate batch finalization and verify that the displayed status reflects the backend response.

---

## 4.3 Interface and Interaction Requirements

### I1 — Display Review Categories

**Requirement:** When a scan batch is opened, each scan is visually identified by one of four review categories: Needs Attention, Confident, Validated, or Flagged.

**Priority:** Must-have

**Testability:** Manual and end-to-end test — Open a batch containing scans in different categories and verify that each category is displayed correctly.

### I2 — Highlight Selected Scan

**Requirement:** When an instructor selects a scan, the interface visually distinguishes that scan from the other scans in the list.

**Priority:** Must-have

**Testability:** Manual test — Select multiple scans and verify that the currently selected scan is consistently highlighted.

### I3 — Update Review Feedback

**Requirement:** When an instructor successfully confirms or flags a scan, the interface updates its displayed status and review progress counter.

**Priority:** Must-have

**Testability:** End-to-end test — Confirm and flag scans and verify that their statuses and the progress counter update.

### I4 — Disable Unavailable Actions

**Requirement:** When an action is unavailable in the current review state, the corresponding button or keyboard shortcut is disabled or unavailable.

**Priority:** Must-have

**Testability:** End-to-end test — Attempt actions on unselected scans and finalized batches and verify that invalid operations cannot be performed.

### I5 — Keyboard Navigation

**Requirement:** When the scan list has focus and an instructor presses the up or down arrow key, the selected scan moves to the previous or next available scan.

**Priority:** Should-have

**Testability:** End-to-end test — Simulate arrow-key navigation and verify that the correct scan becomes selected.

### I6 — Dialog Controls

**Requirement:** When a confirmation or warning dialog is displayed, the interface provides visible confirmation and cancellation controls. Pressing Escape closes dialogs where cancellation is supported.

**Priority:** Should-have

**Testability:** End-to-end test — Open each dialog and verify that its confirmation, cancellation, and Escape behaviors work correctly.

### I7 — Display Review Progress

**Requirement:** When an instructor reviews a scan batch, the interface displays a progress counter showing the number of reviewed scans relative to the total number of scans.

**Priority:** Must-have

**Testability:** End-to-end test — Confirm and flag scans and verify that the progress counter accurately reflects the number reviewed.

### I8 — Roster Search Focus

**Requirement:** When an instructor opens the student roster search, the search field automatically receives keyboard focus.

**Priority:** Should-have

**Testability:** End-to-end test — Open roster search and verify that the instructor can immediately type without clicking the input field.

### I9 — Display Loading States

**Requirement:** When an operation is processing, the interface displays a loading indicator and prevents the instructor from submitting the same operation multiple times.

**Priority:** Must-have

**Testability:** End-to-end test — Simulate a delayed backend response and verify that a loading indicator appears and duplicate submissions are prevented.

### I10 — Display Error Feedback

**Requirement:** When a backend request fails, the interface displays a descriptive error message rather than indicating that the operation succeeded.

**Priority:** Must-have

**Testability:** Integration test — Simulate a failed backend request and verify that an appropriate error message appears.

---

## 4.4 Constraint Requirements

### C1 — Existing Application Integration

**Requirement:** The redesigned interface must operate within the existing PawtoGrader Next.js application without requiring a separate frontend application.

**Priority:** Must-have

**Testability:** Build test — Verify that the interface builds and runs within the existing PawtoGrader project.

### C2 — Authentication and Authorization

**Requirement:** The interface must use PawtoGrader's existing authentication and course authorization mechanisms to restrict access to authorized instructors and course staff.

**Priority:** Must-have

**Testability:** End-to-end test — Verify that authorized users can access the interface and unauthorized users cannot.

### C3 — Existing Backend Integration

**Requirement:** The interface must use PawtoGrader's existing OCR, automatic matching, and submission creation functionality rather than introducing separate processing pipelines.

**Priority:** Must-have

**Testability:** Code review and integration test — Verify that the frontend invokes the existing backend operations.

### C4 — Prevent Changes After Finalization

**Requirement:** When a scan batch enters a backend state that prohibits editing, such as Finalizing or Completed, the interface prevents further student match modifications.

**Priority:** Must-have

**Testability:** End-to-end test — Open a finalized batch and verify that match editing actions are unavailable.

### C5 — Repository Contribution Workflow

**Requirement:** All project changes must be developed within the team's fork of the PawtoGrader repository and submitted to the original repository through pull requests for review.

**Priority:** Must-have

**Testability:** Repository review — Verify that the team uses a fork and that upstream contributions are submitted through pull requests.

---

# Revision Notes from the Client

Thanks for sending this over! The prototype is closer to the real thing than I expected given you built most of it before you had staging access. Four of the five are doable.

## Confidence Percentage Clarification

One has a problem worth knowing now:

The confidence percentage isn't really a percentage. The badge says "suggested (90%)" so it reads like a score, but the worker only ever writes five values, and they're reason codes:

| Value | Meaning                                            |
| ----- | -------------------------------------------------- |
| 1     | The SIS ID and the name both read, and they agree. |
| 0.9   | The SIS ID read, the name didn't.                  |
| 0.6   | The name read, the SIS ID didn't.                  |
| 0.5   | Both read, and they disagree.                      |
| 0     | Nothing read.                                      |

So a threshold has five stops, not a hundred.

And 0.5 isn't a middling row, it's the riskiest one on the page: two students' identities are in play and the worker picked one by trusting the SIS ID over the name. Anything accepting "above 50%" pulls those in.

I'd have the dialog accept by reason instead of by number. "Accept all where the ID and the name agree" is one checkbox and it maps onto what's actually in the database.

We could also look at not rendering that percentage at all, since it's arguably our bug for making it look like a score.

## Scanned Region in the Detected Column

On the other four though:

The scanned region in the Detected column is the best idea here and the cheapest. The region coordinates and the page images are already stored, and we merged a crop component this morning that does exactly this for answer regions.

One thing to watch: identity regions are optional on a template, and when they're missing the worker reads the whole first page, so you'll need a fallback.

## Student Search Instead of Dropdown

Search instead of the dropdown is a clear win. It's currently a 200px native select against the whole roster.

## Keyboard Shortcuts

Shortcuts are fine, there are none today.

## Review Categories Clarification

The categories mostly exist, but there are five, not four:

1. unmatched
2. suggested
3. confirmed
4. skipped
5. created

Created is the one to watch, because once a submission exists the row locks and can't be re-matched.

## Current Functionality

Current functionality, since you asked. Five columns, Exam / Detected / Match / Student / Actions:

### Detected

- The OCR'd name.
- The OCR'd SIS ID.
- A "View scan" button that opens the page image.

### Match

- The status badge.
- A warning line reading `Scan: X, Selected: Y` where the scan and the selection disagree.

### Student

- The dropdown.

### Actions

- Confirm or skip the row.

Staff pick a student, confirm or skip, then press Create submissions.

Changing the student on a suggested row clears the confidence, because that number was about a different person.

---

# Important Implementation Notes

The original requirements and the client revision notes are both included above. The client revision notes provide additional clarifications about the existing backend behavior and should be considered when implementing the relevant functionality.

In particular:

- Do not assume confidence values represent a continuous percentage score.
- Do not use a numeric confidence threshold that would incorrectly accept conflicting identity matches.
- Account for the five existing backend statuses: unmatched, suggested, confirmed, skipped, and created.
- Created rows must not be re-matched.
- Account for optional identity regions when displaying scanned regions.
- Changing the student on a suggested row clears the confidence because the previous confidence applied to a different student.
- Use the existing backend functionality rather than creating separate OCR, matching, or submission-processing pipelines.
- Preserve the existing application architecture and backend.
