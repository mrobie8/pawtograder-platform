"use client";

import type { PendingAcknowledgment, RowAction, ScanReviewActions } from "@/hooks/useScanReview";
import { namesEquivalent } from "@/lib/exam/nameAgreement";
import { needsAcknowledgment, type CategorizeContext, type ScanReviewView } from "@/lib/exam/scanReview";
import type { StudentOption } from "@/lib/exam/rosterSearch";
import { Box, Button, HStack, Table, Text } from "@chakra-ui/react";
import { RosterPicker } from "./RosterPicker";
import { ScanPreview } from "./ScanPreview";
import { ScanCategoryBadge } from "./ScanCategoryBadge";

/**
 * One scanned exam in the review table: what was read, its review category, the student picker and
 * its actions. Clicking the row selects it. It takes the review view of the row, which has no
 * match_confidence, so the confidence can't be shown here (SCRUM-5).
 */
export function ScanRow({
  scan: r,
  selected,
  ctx,
  studentOptions,
  pendingAck,
  matchesFrozen,
  rowAction,
  canPickStudent,
  rosterLoading,
  actions,
  confirmButtonRef
}: {
  scan: ScanReviewView;
  selected: boolean;
  ctx: CategorizeContext;
  studentOptions: StudentOption[];
  /** The open "Confirm anyway" prompt when it is on this row, otherwise null. */
  pendingAck: PendingAcknowledgment | null;
  matchesFrozen: boolean;
  rowAction?: RowAction;
  canPickStudent: boolean;
  rosterLoading: boolean;
  actions: ScanReviewActions;
  /** Receives this row's Confirm button, so focus can return to it after the prompt closes. */
  confirmButtonRef: (id: number, el: HTMLButtonElement | null) => void;
}) {
  const { rosterName } = ctx;
  const locked = r.category === "created" || matchesFrozen || !!rowAction;
  const confirmDisabled = locked || !r.matched_profile_id || !canPickStudent;
  return (
    <Table.Row
      onClick={() => actions.select(r.id)}
      aria-current={selected ? "true" : undefined}
      data-selected={selected ? "" : undefined}
      cursor="pointer"
      bg={selected ? "blue.subtle" : undefined}
      _hover={selected ? undefined : { bg: "bg.muted" }}
      // A bar on the left edge, so the selection doesn't rely on the background color alone.
      boxShadow={selected ? "inset 4px 0 0 0 var(--chakra-colors-blue-solid)" : undefined}
    >
      <Table.Cell>#{r.exam_index + 1}</Table.Cell>
      <Table.Cell>
        <HStack wrap="wrap">
          <ScanPreview scanId={r.id} examIndex={r.exam_index} />
          <Box>
            <Text fontSize="xs">{r.detected_name ?? "—"}</Text>
            <Text fontSize="xs" color="fg.muted">
              SIS: {r.detected_sis_id ?? "—"}
            </Text>
            <Button size="2xs" variant="plain" px={0} onClick={() => actions.viewScan(r.id)}>
              View scan
            </Button>
          </Box>
        </HStack>
      </Table.Cell>
      <Table.Cell>
        <ScanCategoryBadge category={r.category} />
        {r.matched_profile_id && needsAcknowledgment(r, ctx) && (
          <Text fontSize="xs" color="fg.warning" mt={1}>
            Scan: {r.detected_name ? `“${r.detected_name}”` : "no name read"} · Selected: “
            {rosterName(r.matched_profile_id) ?? "unknown"}”
          </Text>
        )}
      </Table.Cell>
      <Table.Cell>
        {/* A click in the picker, or on an option in its menu (a portal, whose events still bubble
            through React), stays in the picker and doesn't also select the row. */}
        <Box data-scan-picker={r.id} onClick={(e) => e.stopPropagation()}>
          {/* The picker ignores a re-choice of the same student, which would un-confirm the row. */}
          <RosterPicker
            ariaLabel={`Student for exam #${r.exam_index + 1}`}
            options={studentOptions}
            value={r.matched_profile_id}
            disabled={locked || !canPickStudent}
            loading={rowAction === "assign" || rosterLoading}
            onChange={(profileId) => void actions.assignStudent(r.id, profileId)}
          />
        </Box>
      </Table.Cell>
      <Table.Cell>
        {pendingAck ? (
          // Keyed on what is being acknowledged: when the row changed under an open prompt and it
          // asks again, it remounts, so focus goes back to Cancel instead of staying on
          // "Confirm anyway", where one more Enter would accept a name nobody has read.
          <Box key={`${pendingAck.profileId}|${pendingAck.detectedName ?? ""}`} role="alert" maxW="260px">
            <Text fontSize="xs" mb={1}>
              {namesEquivalent(pendingAck.detectedName, rosterName(pendingAck.profileId))
                ? `More than one student is named “${rosterName(pendingAck.profileId)}”.`
                : `The scan says ${pendingAck.detectedName ? `“${pendingAck.detectedName}”` : "nothing readable"}, not “${rosterName(pendingAck.profileId) ?? "this student"}”.`}{" "}
              Check the scan first.
            </Text>
            <HStack gap={1}>
              {/* Cancel comes first, where Confirm was, and has focus: a repeated Enter or the
                  second click of a double-click on Confirm lands on it, not on the warning. */}
              <Button
                size="xs"
                variant="ghost"
                autoFocus
                disabled={!!rowAction}
                onClick={() => actions.cancelAcknowledgment(r.id)}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                colorPalette="orange"
                disabled={confirmDisabled}
                loading={rowAction === "confirm"}
                loadingText="Confirm anyway"
                onClick={() => actions.confirm(r.id, pendingAck)}
              >
                Confirm anyway
              </Button>
            </HStack>
          </Box>
        ) : (
          <HStack gap={1}>
            {r.category === "validated" ? (
              // Validated rows take back the confirmation instead; the row returns to Needs Attention.
              <Button
                size="xs"
                variant="outline"
                ref={(el: HTMLButtonElement | null) => confirmButtonRef(r.id, el)}
                onClick={() => actions.unconfirm(r.id)}
                disabled={locked}
                loading={rowAction === "unconfirm"}
                loadingText="Unconfirm"
              >
                Unconfirm
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                ref={(el: HTMLButtonElement | null) => confirmButtonRef(r.id, el)}
                onClick={() => actions.confirm(r.id)}
                disabled={confirmDisabled}
                loading={rowAction === "confirm"}
                loadingText="Confirm"
              >
                Confirm
              </Button>
            )}
            {r.category === "flagged" ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => actions.unflag(r.id)}
                disabled={locked}
                loading={rowAction === "unflag"}
                loadingText="Unflag"
              >
                Unflag
              </Button>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => actions.flag(r.id)}
                disabled={locked}
                loading={rowAction === "flag"}
                loadingText="Flag"
              >
                Flag
              </Button>
            )}
          </HStack>
        )}
      </Table.Cell>
    </Table.Row>
  );
}
