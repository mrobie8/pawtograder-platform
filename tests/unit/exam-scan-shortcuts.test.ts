import { resolveScanShortcut, type ScanShortcutKey, type ScanShortcutState } from "@/lib/exam/scanShortcuts";

const key = (k: string, extra: Partial<ScanShortcutKey> = {}): ScanShortcutKey => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  ...extra
});
const state = (extra: Partial<ScanShortcutState> = {}): ScanShortcutState => ({
  dialogOpen: false,
  ackOpen: false,
  summaryOpen: false,
  selected: { category: "confident", hasStudent: true },
  editsBlocked: false,
  canPickStudent: true,
  rowBusy: false,
  ...extra
});

describe("scan review shortcuts (F16, I5, I6)", () => {
  it("maps keys to actions", () => {
    expect(resolveScanShortcut(key("ArrowDown"), state())).toBe("selectNext");
    expect(resolveScanShortcut(key("ArrowUp"), state())).toBe("selectPrev");
    expect(resolveScanShortcut(key("Enter"), state())).toBe("confirm");
    expect(resolveScanShortcut(key("f"), state())).toBe("toggleFlag");
    expect(resolveScanShortcut(key("F"), state())).toBe("toggleFlag");
    expect(resolveScanShortcut(key("r"), state())).toBe("openRoster");
  });
  it("ignores unmapped keys and modified keys", () => {
    expect(resolveScanShortcut(key("x"), state())).toBeNull();
    expect(resolveScanShortcut(key("f", { metaKey: true }), state())).toBeNull();
    expect(resolveScanShortcut(key("r", { ctrlKey: true }), state())).toBeNull();
    expect(resolveScanShortcut(key("R", { shiftKey: true }), state())).toBeNull();
  });
  it("lets dialogs and the Confirm anyway prompt have the keys", () => {
    for (const k of ["ArrowDown", "Enter", "f", "r", "Escape"]) {
      expect(resolveScanShortcut(key(k), state({ dialogOpen: true }))).toBeNull();
      expect(resolveScanShortcut(key(k), state({ ackOpen: true }))).toBeNull();
    }
  });
  it("only Esc acts in the summary, and it leaves it", () => {
    expect(resolveScanShortcut(key("Escape"), state({ summaryOpen: true }))).toBe("closeSummary");
    expect(resolveScanShortcut(key("Enter"), state({ summaryOpen: true }))).toBeNull();
    expect(resolveScanShortcut(key("ArrowDown"), state({ summaryOpen: true }))).toBeNull();
  });
  it("does not act on Created or frozen rows, or without a selection", () => {
    for (const k of ["Enter", "f", "r"]) {
      expect(resolveScanShortcut(key(k), state({ selected: { category: "created", hasStudent: true } }))).toBeNull();
      expect(resolveScanShortcut(key(k), state({ editsBlocked: true }))).toBeNull();
      expect(resolveScanShortcut(key(k), state({ selected: null }))).toBeNull();
      expect(resolveScanShortcut(key(k), state({ rowBusy: true }))).toBeNull();
    }
    // Arrows still move the selection on a frozen batch.
    expect(resolveScanShortcut(key("ArrowDown"), state({ editsBlocked: true }))).toBe("selectNext");
  });
  it("needs a student to confirm and a loaded roster to pick", () => {
    expect(
      resolveScanShortcut(key("Enter"), state({ selected: { category: "needs_attention", hasStudent: false } }))
    ).toBeNull();
    expect(resolveScanShortcut(key("r"), state({ canPickStudent: false }))).toBeNull();
  });
  it("Enter unconfirms a Validated row, which needs no roster", () => {
    const validated = { category: "validated", hasStudent: true };
    expect(resolveScanShortcut(key("Enter"), state({ selected: validated }))).toBe("unconfirm");
    expect(resolveScanShortcut(key("Enter"), state({ selected: validated, canPickStudent: false }))).toBe("unconfirm");
    expect(resolveScanShortcut(key("Enter"), state({ selected: validated, editsBlocked: true }))).toBeNull();
    expect(resolveScanShortcut(key("Enter"), state({ selected: validated, rowBusy: true }))).toBeNull();
    expect(resolveScanShortcut(key("Enter", { repeat: true }), state({ selected: validated }))).toBeNull();
  });
  it("ignores a held key", () => {
    expect(resolveScanShortcut(key("Enter", { repeat: true }), state())).toBeNull();
  });
});
