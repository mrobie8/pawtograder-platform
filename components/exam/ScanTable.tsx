"use client";

import type { PendingAcknowledgment, ScanReviewActions } from "@/hooks/useScanReview";
import type { CategorizeContext, RosterStudent, ScanRow as Scan } from "@/lib/exam/scanReview";
import { Table } from "@chakra-ui/react";
import { useMemo } from "react";
import { ScanRow, type StudentOption } from "./ScanRow";

/** The Scan & Match review table: one row per scanned exam, in exam order. */
export function ScanTable({
  scans,
  roster,
  ctx,
  pendingAck,
  matchesFrozen,
  actions,
  confirmButtonRef
}: {
  scans: Scan[];
  roster: RosterStudent[];
  ctx: CategorizeContext;
  pendingAck: PendingAcknowledgment | null;
  matchesFrozen: boolean;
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
          sort: s.sortable_name || s.name || ""
        }))
        .sort((a, b) => a.sort.localeCompare(b.sort))
        .map(({ value, label }) => ({ value, label })),
    [roster, ctx]
  );

  return (
    <Table.Root size="sm" variant="outline">
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeader>Exam</Table.ColumnHeader>
          <Table.ColumnHeader>Detected</Table.ColumnHeader>
          <Table.ColumnHeader>Match</Table.ColumnHeader>
          <Table.ColumnHeader>Student</Table.ColumnHeader>
          <Table.ColumnHeader>Actions</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {scans.map((scan) => (
          <ScanRow
            key={scan.id}
            scan={scan}
            ctx={ctx}
            studentOptions={studentOptions}
            pendingAck={pendingAck?.id === scan.id ? pendingAck : null}
            matchesFrozen={matchesFrozen}
            actions={actions}
            confirmButtonRef={confirmButtonRef}
          />
        ))}
      </Table.Body>
    </Table.Root>
  );
}
