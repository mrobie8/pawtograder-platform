/**
 * Keyboard shortcuts for the Scan & Match review table (SCRUM-20, F16, I5, I6). This file only maps
 * a key press and the screen's state to an action name; `useScanReviewShortcuts` runs the action.
 */

export type ScanShortcutAction =
  | "selectNext"
  | "selectPrev"
  | "confirm"
  | "unconfirm"
  | "toggleFlag"
  | "openRoster"
  | "closeSummary";

/** What the map needs to know about the screen when a key is pressed. */
export type ScanShortcutState = {
  /** A dialog (scan image, spot-check, duplicate warning, finalize progress) is open. */
  dialogOpen: boolean;
  /** The "Confirm anyway" prompt is open on a row. */
  ackOpen: boolean;
  /** The review summary replaces the table. */
  summaryOpen: boolean;
  /** The selected row, or null when none is selected or shown. */
  selected: { category: string; hasStudent: boolean } | null;
  /** Match edits are blocked: the batch is frozen, loading, or a bulk action is running. */
  editsBlocked: boolean;
  /** The roster loaded, so a student can be picked. */
  canPickStudent: boolean;
  /** The selected row has an action in flight. */
  rowBusy: boolean;
};

export type ScanShortcutKey = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** The key is held down and repeating. */
  repeat: boolean;
};

/** The target is somewhere the user types, or a control that handles Enter itself. */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  const role = t.getAttribute("role");
  return role === "textbox" || role === "combobox" || role === "searchbox" || role === "listbox";
}

/** Buttons and links turn Enter into a click, so Enter on one must not also confirm the row. */
export function isActivatable(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement && (t.tagName === "BUTTON" || t.tagName === "A" || t.getAttribute("role") === "button")
  );
}

/**
 * The action this key press asks for, or null to leave it alone. Keys never act while a dialog or
 * the "Confirm anyway" prompt is open (they belong to it), and never on a Created or frozen row.
 * The caller checks whether the key was pressed while typing (see `isTypingTarget`).
 */
export function resolveScanShortcut(e: ScanShortcutKey, state: ScanShortcutState): ScanShortcutAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (state.dialogOpen) return null;
  if (state.summaryOpen) return e.key === "Escape" ? "closeSummary" : null;
  if (state.ackOpen) return null;

  if (e.key === "ArrowDown") return "selectNext";
  if (e.key === "ArrowUp") return "selectPrev";

  // Row actions work on the selected row only, and not while repeating or shift-modified.
  if (e.repeat || e.shiftKey) return null;
  const row = state.selected;
  if (!row || row.category === "created" || state.editsBlocked || state.rowBusy) return null;
  switch (e.key) {
    case "Enter":
      // Enter acts like the row's Confirm button, which reads Unconfirm on a Validated row.
      if (row.category === "validated") return "unconfirm";
      return row.hasStudent && state.canPickStudent ? "confirm" : null;
    case "f":
    case "F":
      return "toggleFlag";
    case "r":
    case "R":
      return state.canPickStudent ? "openRoster" : null;
    default:
      return null;
  }
}
