"use client";

import { DialogBody, DialogContent, DialogHeader, DialogRoot, DialogTitle } from "@/components/ui/dialog";
import { HStack, Spinner, Text, VStack } from "@chakra-ui/react";

export type FinalizeProgressDialogProps = {
  open: boolean;
  loaded: boolean;
  confirmedCount: number;
  unfinalizedCount: number;
  submitting: boolean;
};

/**
 * The Finalizing Submissions progress dialog (S8): blocks dismissal while the backend creates
 * submissions for the batch, showing live progress until the batch completes or errors.
 */
export function FinalizeProgressDialog({
  open,
  loaded,
  confirmedCount,
  unfinalizedCount,
  submitting
}: FinalizeProgressDialogProps) {
  const createdSoFar = Math.max(0, confirmedCount - unfinalizedCount);
  const statusText =
    loaded && !submitting && confirmedCount > 0
      ? `Creating submissions: ${createdSoFar} of ${confirmedCount}`
      : "Creating submissions…";

  return (
    <DialogRoot role="alertdialog" open={open} closeOnEscape={false} closeOnInteractOutside={false} size="md">
      <DialogContent>
        <DialogHeader>{open && <DialogTitle>Creating submissions</DialogTitle>}</DialogHeader>
        <DialogBody pb={5}>
          {open && (
            <VStack align="stretch" gap={3}>
              <HStack role="status" gap={3}>
                <Spinner size="sm" />
                <Text fontSize="sm" fontWeight="medium">
                  {statusText}
                </Text>
              </HStack>
              <Text fontSize="sm" color="fg.muted">
                Submissions are being created in the background. You will return to Scan &amp; Match automatically once
                finished.
              </Text>
            </VStack>
          )}
        </DialogBody>
      </DialogContent>
    </DialogRoot>
  );
}
