# Changelog: Changes Since the Requirements Specification

A log of every change made to our requirements since the Requirements Specification, with detailed reasoning.

The baseline is the Requirements Specification in [FinalSpecs.md](FinalSpecs.md), Parts 1 to 4 (requirements F1 to F16, D1 to D6, I1 to I10 and C1 to C5, and states S0 to S8). The changes come from three sources. The client's revision notes at the end of FinalSpecs.md corrected several of our assumptions about the backend. Building the screen on the real data exposed gaps the specification did not cover. Finally, we added a few behaviors during polishing. Each entry names the requirements it affects, what changed, why, and the commits that made the change.

## Summary

| #   | Requirements affected | Change                                                                                   | Commits                |
| --- | --------------------- | ---------------------------------------------------------------------------------------- | ---------------------- |
| 1   | D4, F2, S3            | Confidence is no longer displayed anywhere                                               | `daca55e1`, `32a4e5d6` |
| 2   | I1, F11, F12          | Confident means "SIS ID and name agree", not a confidence threshold                      | `daca55e1`, `e226d3ed` |
| 3   | I1, C4                | A fifth category, Created, for locked rows                                               | `daca55e1`, `32a4e5d6` |
| 4   | I1 (new behavior)     | Category filter buttons with per-category counts                                         | `32a4e5d6`             |
| 5   | F5, D3, S5            | Roster search covers name and email; student ID search is not built                      | `854e00f3`, `0c31726e` |
| 6   | D5, F2                | Name and student ID crops in each row, with a whole-page fallback and Retry              | `b75ed528`, `77b94daa` |
| 7   | F10, F16              | Flagged scans can be unflagged                                                           | `bf8fd385`, `e7459511` |
| 8   | F4, I3, I7 (new)      | Validated scans can be unconfirmed and return to Needs Attention                         | `67223ffb`             |
| 9   | F4 (new behavior)     | Confirming a scan whose name disagrees needs a second, deliberate click                  | `daca55e1`             |
| 10  | F7, F8, F9, S6        | The duplicate warning also opens on Confirm, and No leaves the picker as it was          | `82ebacfd`             |
| 11  | F16, I5               | Shortcuts work from anywhere on the page and are paused in more situations               | `e7459511`             |
| 12  | C4, I4                | An errored batch is read-only too, not only Finalizing and Completed batches             | `daca55e1`, `e0dedada` |
| 13  | I7                    | Reviewed means Validated, Flagged or Created, counted over the whole batch               | `d804bc7d`             |
| 14  | F11, F12, D2          | Bulk confirmation skips scans that changed after the spot-check opened                   | `e226d3ed`             |
| 15  | F13 to F15, S7, S8    | Finalization opens from "Create N submission(s)" and shows a live count                  | `bf8fd385`             |
| 16  | Testability           | Seven end-to-end tests are still pending; unit tests cover part of what they would check | `0c31726e`             |
| 17  | F13, S7               | The review summary warns that leftover exams are locked out once the batch is finalized  | `639bc93b`             |

## Changes in detail

### 1. Confidence is no longer displayed

**Affects:** D4 (Display Match Confidence), F2 (Display Scanned Exams), the S3 description ("each scan row shows its status, its confidence"), and task 2 in the Task Analysis.

**Original requirement:** D4 required the interface to display each scan's confidence value. F2 listed "available confidence values" among the information each scan shows.

**Change:** The screen never displays confidence. The old "suggested (90%)" badge and the "· SIS matched" note are gone. The row component receives a view of the scan that has no confidence field at all, so a later change cannot show it by accident. Confidence is still read in one place, the check that decides whether a scan is Confident (see change 2). D4 is withdrawn. F2 now covers the detected name and SIS ID, the scan crops, the suggested student and the review category.

**Reasoning:** The client told us the value is not a percentage. The OCR worker writes only five values, and each one is a reason code:

| Value | Meaning                                       |
| ----- | --------------------------------------------- |
| 1     | The SIS ID and the name both read, and agree. |
| 0.9   | Only the SIS ID read.                         |
| 0.6   | Only the name read.                           |
| 0.5   | Both read, and they disagree.                 |
| 0     | Nothing read.                                 |

Shown as a percentage, 0.5 looks like a middling match, but it is the riskiest row on the page: two students' identities are in play and the worker picked one by trusting the SIS ID. The client called the percentage "arguably our bug for making it look like a score" and suggested not rendering it. We agreed. The review category already tells the instructor what to do with a scan, and a number that looks like a score invites the wrong conclusion. We recorded the decision as Jira ticket SCRUM-5.

### 2. Confident is defined by reason, not by a threshold

**Affects:** I1 (Display Review Categories), F11 and F12 (bulk confirmation), and Key Design Decision 2 in Part 3.

**Original requirement:** Part 3 defined Confident as "the match is suggested, the SIS ID and name both agree, and the names match." The prototype's bulk confirmation accepted matches above a confidence percentage.

**Change:** A scan is Confident only when all of these hold:

- its match status is suggested and it has a student
- its stored confidence is exactly 1, the "SIS ID and name agree" code
- the name read from the paper names the suggested student, and no other student on the roster shares that name, so confirming it would not need the "Confirm anyway" acknowledgment (change 9)

"Confirm all" offers exactly the Confident scans and nothing else. There is no threshold to set.

**Reasoning:** The client pointed out that a threshold over five reason codes has five stops, not a hundred, and that any threshold "above 50%" pulls in the 0.5 rows where the ID and name disagree. They suggested accepting by reason ("accept all where the ID and the name agree"), which maps onto what the database stores. The roster check covers a case the code alone misses: the worker can read a name that agrees with the SIS ID while two students on the roster share that name. Those scans need a person to look, so they stay in Needs Attention.

### 3. A fifth category: Created

**Affects:** I1 (Display Review Categories), C4 (Prevent Changes After Finalization), and the four categories named throughout Parts 1 and 3.

**Original requirement:** I1 named four categories: Needs Attention, Confident, Validated and Flagged.

**Change:** Scans that already have a submission are in a fifth category, Created. Their badge shows a lock, and every action on the row is disabled: the student picker, Confirm, Unconfirm, Flag and the keyboard shortcuts. The category is checked first, because a Created scan is also confirmed and would otherwise show as Validated.

**Reasoning:** The client told us the backend has five states, not four (unmatched, suggested, confirmed, skipped and created). They singled out created because "once a submission exists the row locks and can't be re-matched." The database refuses any change to such a row, so offering Validated-style actions on it would only produce errors. Making it a visible category tells the instructor why the row cannot change.

### 4. Category filter buttons

**Affects:** I1 (new behavior beyond the requirement).

**Original requirement:** I1 required each scan to be visually identified by its category. It did not say how to find the scans in one category.

**Change:** Buttons above the table filter it to one category or show all scans. Each button shows how many scans the category holds. Selection and arrow-key movement follow the filter, so a hidden row is never the selected one.

**Reasoning:** The problem statement is reviewing hundreds of scans. A badge on each row identifies a scan's category, but the instructor still has to scroll to find the few that need attention. The counts also show at a glance how much work remains in each category, and the filter lets the instructor work through Needs Attention without the scans already handled.

### 5. Roster search covers name and email, not student ID

**Affects:** F5 (Search the Student Roster), D3 (Retrieve Course Roster), S5, and task 5 in the Task Analysis.

**Original requirement:** F5 required searching the roster "by student name or ID." S5 said typing "a name or ID filters the list."

**Change:** The roster picker searches by name and email, ignoring word order and accents. Student ID search is not built. The rest of S5 is implemented as specified: the picker replaces the native dropdown in the Student column, focuses its search box on open (I8), and supports the arrow keys, Enter, double-click and Esc. It keeps the control for clearing a student. It searches only the current course's roster (D3).

**Reasoning:** The client called search instead of the dropdown "a clear win", since the old control was a narrow native select over the whole roster. The roster the screen loads holds each student's name and email, but not their student ID, so ID search would need roster data the screen does not load today. We shipped name and email search and left ID search as an open item. The project README said ID search worked until we corrected it in `0c31726e`.

### 6. Scan crops in each row, with a fallback

**Affects:** D5 (Retrieve Scanned Images) and F2 (Display Scanned Exams).

**Original requirement:** D5 required showing the scanned image when the instructor requests a preview, or an error if it cannot be retrieved.

**Change:** Each row now shows the scanned name and student ID regions as crops next to the OCR text, so the instructor can compare what the paper says with what the OCR read without opening anything. When the exam template has no identity regions, the row shows the first page of the scan instead. If an image fails to load, the row offers Retry. The "View scan" button still opens the full page, and images load only once a row scrolls into view.

**Reasoning:** The client called this "the best idea here and the cheapest": the region coordinates and page images were already stored, and the platform had just merged a crop component for answer regions. They also warned that identity regions are optional on a template, and that without them the worker reads the whole first page. The fallback follows that warning. Loading images on scroll keeps a batch of hundreds of scans from requesting every image at once.

### 7. Flagged scans can be unflagged

**Affects:** F10 (Flag a Scan) and F16 (Keyboard Shortcuts).

**Original requirement:** F10 said a flagged scan "is excluded from submission creation until the issue is resolved", but no requirement described how to resolve it.

**Change:** A flagged scan shows Unflag in place of Flag, and the F key toggles between the two. Unflagging returns the scan to suggested when it still has a student, and to unmatched when it does not. Its category then follows from its data as usual.

**Reasoning:** Without a way back, a scan flagged by mistake would stay out of submission creation for good, and "until the issue is resolved" would have no meaning. The backend stores a flag as the skipped status, so unflagging only has to restore the previous status. The write applies only if the scan is still flagged and has no submission, so it cannot undo another grader's later change.

### 8. Validated scans can be unconfirmed

**Affects:** F4 (Confirm a Student Match), I3 (Update Review Feedback) and I7 (Display Review Progress). This is a new behavior.

**Original requirement:** F4 described confirming a match. No requirement described taking a confirmation back.

**Change:** A Validated scan shows Unconfirm in place of Confirm, and Enter on a selected Validated scan unconfirms it, as it confirms other scans. Unconfirming keeps the student as a suggestion, moves the scan to Needs Attention, and lowers the progress counter by one. The scan leaves the set of scans finalization would turn into submissions until someone confirms it again. Unconfirming also clears the stored confidence, so the scan goes to Needs Attention and not to Confident. As a result, "Confirm all" will not offer it again.

**Reasoning:** Before this change, the only ways to undo a confirmation were to pick a different student or to flag the scan, and neither says "I'm not sure about this one yet." An instructor who has second thoughts about a confirmed scan should look at it again. Sending it to Needs Attention makes it show up as work to do. Sending it back to Confident would let a bulk confirmation re-confirm it without anyone looking. Clearing the confidence follows the same rule the platform already applies when staff change a suggested student: the stored code described the earlier decision, not this one. The write applies only if the scan is still confirmed, has no submission, is not finalized, and still has the student the instructor saw.

### 9. Confirming a scan whose name disagrees needs a second click

**Affects:** F4 (Confirm a Student Match). This is a new behavior, carried over from the existing platform.

**Original requirement:** F4 described a single confirmation that moves the scan to Validated.

**Change:** When the name read from the paper does not name the chosen student, or several students on the roster share that name, Confirm opens an inline prompt in place of confirming. The prompt shows what the scan says and who was selected. Cancel has focus, and "Confirm anyway" writes the confirmation. Keyboard shortcuts are paused while the prompt is open.

**Reasoning:** The platform added this safeguard before our project (issue #1265), and our specification did not mention it. We kept it because it serves the specification's own goal of preventing exams from being assigned to the wrong student. Focus starts on Cancel so that a repeated Enter or the second click of a double-click cannot accept a mismatch nobody has read. The same check decides which scans can be Confident (change 2).

### 10. Duplicate warning: when it opens and what No does

**Affects:** F7, F8 and F9 (duplicate detection and resolution) and S6.

**Original requirement:** F7 required the warning when assigning a student already on another confirmed scan. S6 said No or Esc "returns to the roster list so the user can pick someone else."

**Change:** The warning opens both when the instructor picks a student and when they confirm a scan whose student is already confirmed on another exam. Nothing is written until the instructor answers. Yes or Enter clears the other exam's student first, then sets this one. No or Esc closes the warning, writes nothing, and leaves the roster picker showing the scan's current student. The instructor can reopen the picker with R or a click.

**Reasoning:** Confirming can create a duplicate as easily as picking can: two scans can carry the same suggested student, and confirming the second one would duplicate the first. Checking only on pick would miss that case. We clear the other exam before setting this one so that a failure partway never leaves two confirmed scans for one student. The two writes are not atomic. If the second fails after the first succeeds, the screen reports that the student is on neither exam and reloads. The backend also refuses to finalize a batch with two confirmed scans for one student, so a duplicate cannot reach submission creation either way. Closing the picker on No is simpler and predictable, and reopening it takes one key.

### 11. Keyboard shortcuts work from anywhere and pause in more situations

**Affects:** F16 (Keyboard Shortcuts) and I5 (Keyboard Navigation).

**Original requirement:** I5 applied "when the scan list has focus." F16 listed navigation, confirmation, flagging and roster search.

**Change:** One listener on the whole page handles every shortcut, so the scan list does not need focus:

| Key       | Action                                                                  |
| --------- | ----------------------------------------------------------------------- |
| Up / Down | Select the previous or next shown scan                                  |
| Enter     | Confirm the selected scan's student, or unconfirm it if it is Validated |
| F         | Flag or unflag the selected scan                                        |
| R         | Open the student picker                                                 |
| Esc       | Leave the review summary                                                |

The shortcuts are paused while the instructor types in a field, while a dialog or the "Confirm anyway" prompt is open, and with Ctrl, Cmd or Alt held. Row actions also ignore held-down repeating keys, rows that are Created or busy, and batches whose edits are frozen. Enter on a focused button activates the button and does not also confirm the row.

**Reasoning:** Requiring focus on the list would make the shortcuts stop working after any click elsewhere on the page, which is the opposite of what a fast keyboard workflow needs. Part 3 already planned "one keyboard listener in the controller" (Design Decision 4a), so this change brings I5 in line with the architecture. The extra pauses prevent a key meant for a dialog, a text field or a repeated press from changing a scan nobody looked at.

### 12. An errored batch is read-only too

**Affects:** C4 (Prevent Changes After Finalization) and I4 (Disable Unavailable Actions).

**Original requirement:** C4 named Finalizing and Completed as the states that prohibit editing.

**Change:** A batch in the error state is also read-only. The instructor can still create submissions for its confirmed, unfinalized exams without retrying processing first. Match edits are also blocked while a finalization or bulk confirmation is running, while another action on the same row is in flight, and until the rows have loaded. Every button shows its loading state, and repeat clicks are ignored (I9). Failures show a descriptive error and never report success (I10).

**Reasoning:** An errored batch may still have finalization work running in the background, so edits made then could conflict with submissions being created. The platform settled this behavior in issue #1270, and we kept it. Blocking edits during long-running actions closes the window in which a double-click or a stale screen could send a second write.

### 13. What counts as reviewed

**Affects:** I7 (Display Review Progress) and F4.

**Original requirement:** I7 required a counter of reviewed scans out of all scans, without defining "reviewed."

**Change:** A scan counts as reviewed when it is Validated, Flagged or Created. The counter reads "N of M reviewed", counts the whole batch even while a category filter is on, and screen readers announce it. It appears after the first load, so a batch never flashes "0 of 0."

**Reasoning:** Validated, Flagged and Created are the categories where a person has made a decision. Confident scans are suggestions nobody has checked yet, so counting them would overstate progress. Counting only the filtered rows would make the counter jump each time the instructor changes the filter.

### 14. Bulk confirmation skips scans that changed

**Affects:** F11 and F12 (bulk confirmation) and D2 (Persist Review Decisions).

**Original requirement:** F12 said accepting the spot-check confirms "all eligible confident matches."

**Change:** The spot-check lists each Confident scan with the name read from it and the student it goes to. Yes (or Enter, since Yes has focus) confirms them in a single update. The update applies only to scans that are still exactly as the spot-check showed them: still suggested, still stored with the "SIS ID and name agree" code, and still on the same student. A scan another grader or the worker changed after the dialog opened is skipped, and the screen reports how many scans it confirmed. No or Esc closes the dialog and changes nothing.

**Reasoning:** The instructor approved the list shown in the dialog, not whatever the rows hold a moment later. Confirming a scan that changed after the dialog opened would confirm something nobody checked. The same guarded-write rule applies to every other write on this screen.

### 15. Finalization opens from "Create N submission(s)" and shows a live count

**Affects:** F13, F14 and F15 (summary, finalization and results), and states S7 and S8.

**Original requirement:** S7 had a "Finalize N submission(s)" button. S8 was a progress dialog, and F15 required a "Submissions created" status on success and an error with a way back to the summary on failure.

**Change:** The button on the review table reads "Create N submission(s)" and opens the review summary (S7), which lists every scan with its student or its flag. Finalizing from there opens the progress dialog (S8). The dialog reads "Creating submissions: X of Y" as the backend works, and it cannot be dismissed while submissions are being created. On success the instructor returns to Scan & Match with the batch tagged "Submissions created." On failure the instructor returns to the review summary with an error, as F15 specified.

**Reasoning:** "Create submissions" is the platform's existing name for this step, and the client used it to describe the current workflow. A live count tells the instructor that a long job on a large batch is progressing rather than stuck. Blocking dismissal prevents edits while the batch is frozen for finalization (change 12).

### 16. Testability: seven end-to-end tests still pending

**Affects:** the Testability lines of F1, F4, C2, C4, I4, I6 and I9.

**Original requirement:** Each of these requirements named an end-to-end test as its testability method.

**Change:** The end-to-end tests for these seven requirements are still marked `test.fixme` in `tests/e2e/exam-scan-match-redesign.spec.ts` and show as skipped. Part of what they would check is covered by unit tests instead. For example, `scan-match-access.test.tsx` checks that only course staff can reach the route (C2), and `scan-match-flag-unflag.test.tsx` and `use-scan-review.test.tsx` check that actions are disabled on Created scans and frozen batches (C4, I4) and that repeat submissions are ignored (I9). The project README lists which test files cover which requirements.

**Reasoning:** The end-to-end tests need a local Supabase with seeded scan batches, and unit tests could cover the same rules sooner and run without a database. The pending tests remain listed so the gap stays visible.

### 17. The review summary warns about leftover exams

**Affects:** F13 (Display Review Summary) and state S7.

**Original requirement:** F13 required the summary to display each scan's assigned student or flagged status. It said nothing about what happens to the scans that are not finalized.

**Change:** When flagged or unreviewed exams remain and the batch can still be finalized, the summary shows a red warning in place of the grey note. The warning says how many exams will not get a submission, split into flagged and not yet reviewed. It also says that finalizing locks the batch, so those exams can no longer be matched or reviewed in it, and that their submissions can be created later by uploading them again as a new batch. The grey note ("Only validated exams without a submission will be created") stays when nothing is left over, and when the batch is already locked. Finalizing still does not require every exam to be reviewed.

**Reasoning:** Creating submissions is allowed with exams still unreviewed, and we kept that. But the backend marks the batch completed as soon as every confirmed exam has its submission, and a database trigger then refuses any match change in that batch. The leftover exams are locked for good. The grey note said only that they were "excluded from submission creation", which reads as if they were skipped this time and could be finished later. The original screen gave no warning before Create either. It mentioned the lock only in the help text for errored batches, and it suggested uploading again as a new batch only for uploads with missing pages. Showing the consequence before the click lets the instructor go back and review or flag the remaining exams, or finalize knowing what follows. The advice is to upload only the leftover exams. A new batch that confirms a student who already has a submission is refused by the backend at finalization.

## Requirements unchanged

These requirements were implemented as written in the Requirements Specification, and no entry above changes them: F3, F6, D1, D6, I2, I8, I10, C1, C3 and C5. I8 and I10 are mentioned in changes 5 and 12 only to note that they hold.
