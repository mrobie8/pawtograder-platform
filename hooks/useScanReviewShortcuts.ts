"use client";

import type { ScanReviewActions } from "@/hooks/useScanReview";
import { isActivatable, isTypingTarget, resolveScanShortcut, type ScanShortcutState } from "@/lib/exam/scanShortcuts";
import { useEffect, useRef } from "react";

/** Finds the picker button of one exam row (see ScanRow's data-scan-picker). */
function pickerButton(id: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-scan-picker="${id}"] [role="combobox"]`);
}

/**
 * One document-level keydown listener for the review table (SCRUM-20). Up/Down move the selection,
 * Enter confirms (or unconfirms a Validated row), F flags or unflags, R opens the roster picker, Esc leaves the summary.
 * It ignores keys pressed in an input and defers to open dialogs; see `resolveScanShortcut`.
 */
export function useScanReviewShortcuts({
  state,
  selectedId,
  selectedFlagged,
  actions
}: {
  state: ScanShortcutState;
  selectedId: number | null;
  selectedFlagged: boolean;
  actions: ScanReviewActions;
}) {
  // The listener is attached once and reads the latest values, so it never acts on stale state.
  const latest = useRef({ state, selectedId, selectedFlagged, actions });
  latest.current = { state, selectedId, selectedFlagged, actions };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (isTypingTarget(e.target)) return;
      // A focused button or link already handles Enter (and Space) itself.
      if (e.key === "Enter" && isActivatable(e.target)) return;
      const { state, selectedId, selectedFlagged, actions } = latest.current;
      const action = resolveScanShortcut(e, state);
      if (!action) return;
      // Any other open dialog on the page (such as the course-wide shortcuts help) has the keys too.
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      e.preventDefault();
      switch (action) {
        case "selectNext":
          actions.selectNext();
          break;
        case "selectPrev":
          actions.selectPrev();
          break;
        case "confirm":
          if (selectedId !== null) void actions.confirm(selectedId);
          break;
        case "unconfirm":
          if (selectedId !== null) void actions.unconfirm(selectedId);
          break;
        case "toggleFlag":
          if (selectedId !== null) void (selectedFlagged ? actions.unflag(selectedId) : actions.flag(selectedId));
          break;
        case "openRoster":
          if (selectedId !== null) pickerButton(selectedId)?.click();
          break;
        case "closeSummary":
          actions.closeSummary();
          break;
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
