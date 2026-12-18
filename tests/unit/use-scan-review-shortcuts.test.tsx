/**
 * Unit tests for useScanReviewShortcuts and DOM target guards (isTypingTarget, isActivatable).
 * Covers F16, I5, and I6 keyboard dispatch without requiring a full browser.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { useScanReviewShortcuts } from "@/hooks/useScanReviewShortcuts";
import { isActivatable, isTypingTarget, type ScanShortcutState } from "@/lib/exam/scanShortcuts";
import type { ScanReviewActions } from "@/hooks/useScanReview";

function makeActions(): jest.Mocked<ScanReviewActions> {
  return {
    select: jest.fn(),
    selectNext: jest.fn(),
    selectPrev: jest.fn(),
    setCategoryFilter: jest.fn(),
    confirm: jest.fn().mockResolvedValue(undefined),
    unconfirm: jest.fn().mockResolvedValue(undefined),
    cancelAcknowledgment: jest.fn(),
    flag: jest.fn().mockResolvedValue(undefined),
    unflag: jest.fn().mockResolvedValue(undefined),
    assignStudent: jest.fn().mockResolvedValue(undefined),
    reassignDuplicate: jest.fn().mockResolvedValue(undefined),
    openSpotCheck: jest.fn(),
    confirmAllConfident: jest.fn().mockResolvedValue(undefined),
    viewScan: jest.fn(),
    openSummary: jest.fn(),
    closeSummary: jest.fn(),
    finalize: jest.fn().mockResolvedValue(undefined),
    closeDialog: jest.fn(),
    refresh: jest.fn().mockResolvedValue(undefined)
  };
}

const baseState = (extra: Partial<ScanShortcutState> = {}): ScanShortcutState => ({
  dialogOpen: false,
  ackOpen: false,
  summaryOpen: false,
  selected: { category: "confident", hasStudent: true },
  editsBlocked: false,
  canPickStudent: true,
  rowBusy: false,
  ...extra
});

function ShortcutHost({
  state,
  selectedId = 42,
  selectedFlagged = false,
  actions,
  onPickerClick = jest.fn(),
  showOpenDialog = false
}: {
  state: ScanShortcutState;
  selectedId?: number | null;
  selectedFlagged?: boolean;
  actions: ScanReviewActions;
  onPickerClick?: () => void;
  showOpenDialog?: boolean;
}) {
  useScanReviewShortcuts({ state, selectedId, selectedFlagged, actions });
  return (
    <div>
      <input aria-label="Text input" />
      <textarea aria-label="Text area" />
      <button type="button">Action button</button>
      <div data-scan-picker="42">
        <button type="button" role="combobox" aria-expanded="false" aria-controls="roster-list" onClick={onPickerClick}>
          Student
        </button>
      </div>
      {showOpenDialog && <div role="dialog" data-state="open" />}
    </div>
  );
}

describe("DOM target guards (F16)", () => {
  it("recognizes typing targets (inputs, textareas, selects, comboboxes, contentEditable)", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const searchbox = document.createElement("div");
    searchbox.setAttribute("role", "searchbox");
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    const plain = document.createElement("div");

    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(isTypingTarget(select)).toBe(true);
    expect(isTypingTarget(searchbox)).toBe(true);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(plain)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("recognizes buttons and links so Enter on them does not also confirm a row", () => {
    const button = document.createElement("button");
    const link = document.createElement("a");
    const roleBtn = document.createElement("div");
    roleBtn.setAttribute("role", "button");
    const plain = document.createElement("span");

    expect(isActivatable(button)).toBe(true);
    expect(isActivatable(link)).toBe(true);
    expect(isActivatable(roleBtn)).toBe(true);
    expect(isActivatable(plain)).toBe(false);
  });
});

describe("useScanReviewShortcuts document listener (F16, I5, I6)", () => {
  it("dispatches navigation, confirm, flag, and roster open actions", () => {
    const actions = makeActions();
    const onPickerClick = jest.fn();
    render(<ShortcutHost state={baseState()} actions={actions} onPickerClick={onPickerClick} />);

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.keyDown(document.body, { key: "f" });
    fireEvent.keyDown(document.body, { key: "r" });

    expect(actions.selectNext).toHaveBeenCalledTimes(1);
    expect(actions.selectPrev).toHaveBeenCalledTimes(1);
    expect(actions.confirm).toHaveBeenCalledWith(42);
    expect(actions.flag).toHaveBeenCalledWith(42);
    expect(onPickerClick).toHaveBeenCalledTimes(1);
  });

  it("dispatches unconfirm on Validated rows, unflag on Flagged rows, and Escape on summary", () => {
    const actions = makeActions();
    const { rerender } = render(
      <ShortcutHost state={baseState({ selected: { category: "validated", hasStudent: true } })} actions={actions} />
    );
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(actions.unconfirm).toHaveBeenCalledWith(42);

    rerender(
      <ShortcutHost
        state={baseState({ selected: { category: "flagged", hasStudent: false } })}
        selectedFlagged
        actions={actions}
      />
    );
    fireEvent.keyDown(document.body, { key: "f" });
    expect(actions.unflag).toHaveBeenCalledWith(42);

    rerender(<ShortcutHost state={baseState({ summaryOpen: true })} actions={actions} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(actions.closeSummary).toHaveBeenCalledTimes(1);
  });

  it("ignores keys while typing, Enter on a focused button, and keys when another dialog is open", () => {
    const actions = makeActions();
    const { rerender } = render(<ShortcutHost state={baseState()} actions={actions} />);

    fireEvent.keyDown(screen.getByLabelText("Text input"), { key: "f" });
    fireEvent.keyDown(screen.getByLabelText("Text area"), { key: "r" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Action button" }), { key: "Enter" });

    expect(actions.flag).not.toHaveBeenCalled();
    expect(actions.confirm).not.toHaveBeenCalled();

    rerender(<ShortcutHost state={baseState()} actions={actions} showOpenDialog />);
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(actions.selectNext).not.toHaveBeenCalled();
    expect(actions.confirm).not.toHaveBeenCalled();
  });
});
