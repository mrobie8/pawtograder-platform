"use client";

import { DialogBody, DialogContent, DialogFooter, DialogHeader, DialogRoot, DialogTitle } from "@/components/ui/dialog";
import type { SpotCheckRow } from "@/hooks/useScanReview";
import { Button, Table, Text } from "@chakra-ui/react";
import { useRef } from "react";

/**
 * The "Confirm all" spot-check (S4): the Confident scans, with the name read off each and the student
 * it goes to, so the reviewer can look before confirming them together. Yes (or Enter, since Yes has
 * focus) confirms; No or Esc closes and changes nothing.
 */
export function SpotCheckDialog({
  rows,
  error,
  busy,
  confirmDisabled,
  onConfirm,
  onCancel
}: {
  /** The Confident scans, or null when the dialog is closed. */
  rows: SpotCheckRow[] | null;
  error: string | null;
  busy: boolean;
  confirmDisabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const yesButton = useRef<HTMLButtonElement>(null);
  const count = rows?.length ?? 0;
  return (
    <DialogRoot
      role="alertdialog"
      open={rows !== null}
      onOpenChange={(d) => {
        if (!d.open) onCancel();
      }}
      initialFocusEl={() => yesButton.current}
      size="lg"
      scrollBehavior="inside"
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Confirm {count} confident match{count === 1 ? "" : "es"}?
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Text fontSize="sm" mb={3}>
            On each of these exams, the SIS id and the name read from the paper both match the student. Check the list
            before confirming them all.
          </Text>
          <Table.Root size="sm" variant="outline">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>Exam</Table.ColumnHeader>
                <Table.ColumnHeader>Name on the scan</Table.ColumnHeader>
                <Table.ColumnHeader>Student</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows?.map((row) => (
                <Table.Row key={row.id}>
                  <Table.Cell>#{row.examIndex + 1}</Table.Cell>
                  <Table.Cell>{row.detectedName ?? "—"}</Table.Cell>
                  <Table.Cell>{row.studentName ?? "—"}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          {error && (
            <Text role="alert" color="fg.error" fontSize="sm" mt={3}>
              Nothing was confirmed: {error}
            </Text>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            No
          </Button>
          <Button
            ref={yesButton}
            colorPalette="green"
            onClick={onConfirm}
            loading={busy}
            loadingText={`Yes, confirm ${count}`}
            disabled={busy || confirmDisabled || count === 0}
          >
            Yes, confirm {count}
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  );
}
