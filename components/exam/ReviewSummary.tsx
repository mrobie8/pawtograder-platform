"use client";

import type { CategorizeContext, ScanReviewView } from "@/lib/exam/scanReview";
import { Badge, Button, Heading, HStack, Table, Text, VStack, Wrap } from "@chakra-ui/react";
import { useEffect } from "react";

export type ReviewSummaryProps = {
  rows: readonly ScanReviewView[];
  ctx: CategorizeContext;
  unfinalizedCount: number;
  flaggedCount: number;
  unreviewedCount: number;
  createdCount: number;
  canFinalize: boolean;
  matchesFrozen: boolean;
  busy: boolean;
  error: string | null;
  onFinalize: () => void;
  onBack: () => void;
};

type SummaryRowStatus = {
  label: string;
  colorPalette: string;
};

function summaryRowStatus(row: ScanReviewView): SummaryRowStatus {
  if (row.category === "created") {
    return { label: "Already created", colorPalette: "blue" };
  }
  if (row.category === "flagged") {
    return { label: "Flagged", colorPalette: "red" };
  }
  if (row.category === "validated") {
    return row.finalized_at
      ? { label: "Already created", colorPalette: "blue" }
      : { label: "To be created", colorPalette: "green" };
  }
  return { label: "Not yet reviewed", colorPalette: "orange" };
}

/**
 * The Review Summary view (S7): replaces the scan table so the instructor can check every scan in
 * the batch before creating submissions. Takes ScanReviewView rows, which omit match_confidence so
 * confidence values are never rendered here. Esc or "Back to review" returns to the scan table.
 */
export function ReviewSummary({
  rows,
  ctx,
  unfinalizedCount,
  flaggedCount,
  unreviewedCount,
  createdCount,
  canFinalize,
  matchesFrozen,
  busy,
  error,
  onFinalize,
  onBack
}: ReviewSummaryProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy || event.defaultPrevented) return;
      const hasOpenDialog = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some(
        (el) => !el.hasAttribute("hidden") && el.getAttribute("data-state") !== "closed"
      );
      if (hasOpenDialog) return;
      event.preventDefault();
      onBack();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onBack]);

  return (
    <VStack as="section" aria-label="Review summary" align="stretch" gap={3}>
      <HStack justify="space-between" wrap="wrap" gap={2}>
        <Heading size="sm">Review summary</Heading>
        <HStack gap={2}>
          <Button size="sm" variant="outline" onClick={onBack} disabled={busy}>
            Back to review
          </Button>
          {/* canFinalize enforces batch status (not finalizing/completed) while still allowing
              recovery finalization of confirmed rows on an errored batch (#1270). */}
          <Button size="sm" colorPalette="green" onClick={onFinalize} loading={busy} disabled={!canFinalize || busy}>
            Finalize {unfinalizedCount} submission(s)
          </Button>
        </HStack>
      </HStack>

      <Wrap role="group" aria-label="Review summary counts" gap={2}>
        <Badge colorPalette="green">To be created: {unfinalizedCount}</Badge>
        <Badge colorPalette="red">Flagged: {flaggedCount}</Badge>
        <Badge colorPalette="orange">Not yet reviewed: {unreviewedCount}</Badge>
        <Badge colorPalette="blue">Already created: {createdCount}</Badge>
      </Wrap>

      {canFinalize && flaggedCount + unreviewedCount > 0 ? (
        // Finalizing locks the whole batch (exam_scanned_submission_freeze_match), so the scans left
        // out now can never be matched or turned into submissions from this batch.
        <Text fontSize="sm" color="fg.error" fontWeight="medium">
          {flaggedCount + unreviewedCount} exam(s) will not get a submission ({flaggedCount} flagged, {unreviewedCount}{" "}
          not yet reviewed). After you finalize, this batch is locked and these exams can no longer be matched or
          reviewed here. To create their submissions later, upload them again as a new batch.
        </Text>
      ) : (
        <Text fontSize="sm" color="fg.muted">
          Only validated exams without a submission will be created. Flagged and unreviewed exams are excluded from
          submission creation.
        </Text>
      )}

      {matchesFrozen && canFinalize && (
        <Text fontSize="xs" color="fg.muted">
          Match edits are locked for this batch, but confirmed exams can still be finalized.
        </Text>
      )}

      {error && (
        <Text role="alert" color="fg.error" fontSize="sm">
          {error}
        </Text>
      )}

      <Table.Root size="sm" variant="outline">
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeader>Exam</Table.ColumnHeader>
            <Table.ColumnHeader>Detected name</Table.ColumnHeader>
            <Table.ColumnHeader>Student</Table.ColumnHeader>
            <Table.ColumnHeader>Status</Table.ColumnHeader>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.length === 0 ? (
            <Table.Row>
              <Table.Cell colSpan={4}>
                <Text fontSize="sm" color="fg.muted">
                  No exams in this batch.
                </Text>
              </Table.Cell>
            </Table.Row>
          ) : (
            rows.map((r) => {
              const status = summaryRowStatus(r);
              const student = r.matched_profile_id
                ? (ctx.rosterName(r.matched_profile_id) ?? "Student not on the roster")
                : "—";
              return (
                <Table.Row key={r.id}>
                  <Table.Cell>#{r.exam_index + 1}</Table.Cell>
                  <Table.Cell>{r.detected_name ?? "—"}</Table.Cell>
                  <Table.Cell>{student}</Table.Cell>
                  <Table.Cell>
                    <Badge colorPalette={status.colorPalette}>{status.label}</Badge>
                  </Table.Cell>
                </Table.Row>
              );
            })
          )}
        </Table.Body>
      </Table.Root>
    </VStack>
  );
}
