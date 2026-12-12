"use client";

import { DialogBody, DialogContent, DialogFooter, DialogHeader, DialogRoot, DialogTitle } from "@/components/ui/dialog";
import { Button, Text } from "@chakra-ui/react";
import { useRef } from "react";

/**
 * The duplicate-student warning (S6): the student is already confirmed on another exam. Yes (or Enter,
 * since Yes has focus) moves them here by clearing the other exam first; No or Esc closes, leaving the
 * roster picker as it was and changing nothing (F9).
 */
export function DuplicateStudentDialog({
  warning,
  busy,
  onYes,
  onNo
}: {
  /** What to warn about, or null when the dialog is closed. */
  warning: { studentName: string | null; examIndex: number; otherExamIndex: number; error: string | null } | null;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const yesButton = useRef<HTMLButtonElement>(null);
  const student = warning?.studentName ?? "This student";
  return (
    <DialogRoot
      role="alertdialog"
      open={warning !== null}
      onOpenChange={(d) => {
        if (!d.open && !busy) onNo();
      }}
      initialFocusEl={() => yesButton.current}
      closeOnInteractOutside={false}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Student already matched</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Text fontSize="sm">
            {student} is already confirmed on exam #{(warning?.otherExamIndex ?? 0) + 1}. Move them to exam #
            {(warning?.examIndex ?? 0) + 1}? Exam #{(warning?.otherExamIndex ?? 0) + 1} will go back to needing a
            student.
          </Text>
          {warning?.error && (
            <Text role="alert" color="fg.error" fontSize="sm" mt={3}>
              Nothing was changed: {warning.error}
            </Text>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onNo} disabled={busy}>
            No
          </Button>
          <Button ref={yesButton} colorPalette="orange" onClick={onYes} loading={busy} loadingText="Moving…">
            Yes, move student
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  );
}
