"use client";

import type { PendingAcknowledgment, RowAction, ScanReviewActions } from "@/hooks/useScanReview";
import type { CategorizeContext, RosterStudent, ScanReviewView } from "@/lib/exam/scanReview";
import type { StudentOption } from "@/lib/exam/rosterSearch";
import { Table, Text } from "@chakra-ui/react";
import { useMemo } from "react";
import { ScanRow } from "./ScanRow";

/** The Scan & Match review table: one row per scanned exam the filter shows, in exam order. */
export function ScanTable({
  rows,
  selectedScanId,
  roster,
  ctx,
  pendingAck,
  matchesFrozen,
  rowBusy,
  canPickStudent,
  rosterLoading,
  actions,
  confirmButtonRef
}: {
  rows: ScanReviewView[];
  selectedScanId: number | null;
  roster: RosterStudent[];
  ctx: CategorizeContext;
  pendingAck: PendingAcknowledgment | null;
  matchesFrozen: boolean;
  rowBusy: Partial<Record<number, RowAction>>;
  canPickStudent: boolean;
  rosterLoading: boolean;
  actions: ScanReviewActions;
  confirmButtonRef: (id: number, el: HTMLButtonElement | null) => void;
}) {
  // One searchable option list for every row, sorted the way the roster is (#1270).
  // Two students with the same name would be two identical options, and picking the wrong one gives
  // one student's exam to the other. Those labels carry the email staff already see on the
  // enrollments page; every other label is just the name.
  const studentOptions = useMemo<StudentOption[]>(
    () =>
      roster
        .map((s) => ({
          value: s.profile_id,
          label: ctx.nameIsShared(s.name) ? `${s.name} (${s.email ?? "no email"})` : (s.name ?? s.profile_id),
          name: s.name,
          email: s.email,
          sort: s.sortable_name || s.name || ""
        }))
        .sort((a, b) => a.sort.localeCompare(b.sort))
        .map(({ value, label, name, email }) => ({ value, label, name, email })),
    [roster, ctx]
  );

  return (
    <Table.Root size="sm" variant="outline">
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeader>Exam</Table.ColumnHeader>
          <Table.ColumnHeader>Detected</Table.ColumnHeader>
          <Table.ColumnHeader>Category</Table.ColumnHeader>
          <Table.ColumnHeader>Student</Table.ColumnHeader>
          <Table.ColumnHeader>Actions</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.length === 0 ? (
          <Table.Row>
            <Table.Cell colSpan={5}>
              <Text fontSize="sm" color="fg.muted">
                No exams in this category.
              </Text>
            </Table.Cell>
          </Table.Row>
        ) : (
          rows.map((scan) => (
            <ScanRow
              key={scan.id}
              scan={scan}
              selected={scan.id === selectedScanId}
              ctx={ctx}
              studentOptions={studentOptions}
              pendingAck={pendingAck?.id === scan.id ? pendingAck : null}
              matchesFrozen={matchesFrozen}
              rowAction={rowBusy[scan.id]}
              canPickStudent={canPickStudent}
              rosterLoading={rosterLoading}
              actions={actions}
              confirmButtonRef={confirmButtonRef}
            />
          ))
        )}
      </Table.Body>
    </Table.Root>
  );
}
