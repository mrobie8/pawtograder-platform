/**
 * SCRUM-14: the searchable roster picker that replaces the Student column's react-select. The filter
 * itself is in exam-roster-search.test.ts; this covers how the picker opens, moves and picks.
 */
import { RosterPicker } from "@/components/exam/RosterPicker";
import type { StudentOption } from "@/lib/exam/rosterSearch";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const options: StudentOption[] = [
  { value: "ada", label: "Ada Lovelace", name: "Ada Lovelace", email: "ada@example.edu" },
  { value: "dana1", label: "Dana Lee (dana.lee@example.edu)", name: "Dana Lee", email: "dana.lee@example.edu" },
  { value: "dana2", label: "Dana Lee (dlee2@example.edu)", name: "Dana Lee", email: "dlee2@example.edu" },
  { value: "grace", label: "Grace Hopper", name: "Grace Hopper", email: "grace@example.edu" }
];

beforeAll(() => {
  // jsdom has no ResizeObserver; Chakra's popover positioning uses it (same shim as the survey tests).
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

function setup(props: Partial<React.ComponentProps<typeof RosterPicker>> = {}) {
  const onChange = jest.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <RosterPicker options={options} value={null} ariaLabel="Student for exam #1" onChange={onChange} {...props} />
    </ChakraProvider>
  );
  return { onChange, trigger: () => screen.getByLabelText("Student for exam #1") };
}

async function open(trigger: HTMLElement) {
  fireEvent.click(trigger);
  return screen.findByLabelText("Search students");
}

const names = () => screen.getAllByRole("option").map((o) => o.getAttribute("aria-label"));

test("opening the list puts focus in the search box and lists the whole roster (I8)", async () => {
  const { trigger } = setup();
  const search = await open(trigger());
  await waitFor(() => expect(search).toHaveFocus());
  expect(names()).toEqual([
    "Ada Lovelace",
    "Dana Lee (dana.lee@example.edu)",
    "Dana Lee (dlee2@example.edu)",
    "Grace Hopper"
  ]);
});

test("typing narrows the list by name or email, and Enter picks the first result (F5, F6)", async () => {
  const { trigger, onChange } = setup();
  const search = await open(trigger());
  fireEvent.change(search, { target: { value: "hopper" } });
  expect(names()).toEqual(["Grace Hopper"]);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("grace");
});

test("two students with the same name are told apart by email (F5)", async () => {
  const { trigger, onChange } = setup();
  const search = await open(trigger());
  fireEvent.change(search, { target: { value: "dana lee" } });
  expect(names()).toEqual(["Dana Lee (dana.lee@example.edu)", "Dana Lee (dlee2@example.edu)"]);
  fireEvent.change(search, { target: { value: "dlee2@" } });
  expect(names()).toEqual(["Dana Lee (dlee2@example.edu)"]);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("dana2");
});

test("the arrow keys move the highlight, and Enter picks the highlighted student", async () => {
  const { trigger, onChange } = setup();
  const search = await open(trigger());
  const highlighted = () => screen.getAllByRole("option").findIndex((o) => o.hasAttribute("data-active"));
  expect(highlighted()).toBe(0);
  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(highlighted()).toBe(2);
  fireEvent.keyDown(search, { key: "ArrowUp" });
  expect(highlighted()).toBe(1);
  // The search box points at the highlighted option for screen readers.
  expect(search.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1].id);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("dana1");
});

test("the highlight stops at the ends of the list", async () => {
  const { trigger } = setup();
  const search = await open(trigger());
  for (let i = 0; i < 10; i++) fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(screen.getAllByRole("option")[3]).toHaveAttribute("data-active");
  for (let i = 0; i < 10; i++) fireEvent.keyDown(search, { key: "ArrowUp" });
  expect(screen.getAllByRole("option")[0]).toHaveAttribute("data-active");
});

test("a double-click picks a student; a single click only highlights", async () => {
  const { trigger, onChange } = setup();
  await open(trigger());
  const grace = screen.getByRole("option", { name: "Grace Hopper" });
  fireEvent.click(grace);
  expect(onChange).not.toHaveBeenCalled();
  expect(grace).toHaveAttribute("data-active");
  fireEvent.doubleClick(grace);
  expect(onChange).toHaveBeenCalledWith("grace");
});

test("Esc closes the list without choosing anyone", async () => {
  const { trigger, onChange } = setup();
  const search = await open(trigger());
  fireEvent.keyDown(search, { key: "Escape" });
  await waitFor(() => expect(screen.queryByLabelText("Search students")).not.toBeInTheDocument());
  expect(onChange).not.toHaveBeenCalled();
});

test("choosing the student the exam already has does nothing", async () => {
  const { trigger, onChange } = setup({ value: "ada" });
  expect(trigger()).toHaveTextContent("Ada Lovelace");
  const search = await open(trigger());
  fireEvent.change(search, { target: { value: "ada" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByLabelText("Search students")).not.toBeInTheDocument());
});

test("an empty result list says so, and Enter picks no one", async () => {
  const { trigger, onChange } = setup();
  const search = await open(trigger());
  fireEvent.change(search, { target: { value: "zzz" } });
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  expect(screen.getByText(/No students match/)).toBeInTheDocument();
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).not.toHaveBeenCalled();
});

test("the clear control removes the student, and shows only when there is one", () => {
  const empty = setup();
  expect(screen.queryByRole("button", { name: "Clear Student for exam #1" })).not.toBeInTheDocument();
  expect(empty.onChange).not.toHaveBeenCalled();
});

test("clearing a chosen student reports null", () => {
  const { onChange } = setup({ value: "grace" });
  fireEvent.click(screen.getByRole("button", { name: "Clear Student for exam #1" }));
  expect(onChange).toHaveBeenCalledWith(null);
});

test("a student missing from the roster is named as such, not shown as empty", () => {
  const { trigger } = setup({ value: "someone-else" });
  expect(trigger()).toHaveTextContent("Student not on the roster");
});

test("a disabled picker doesn't open and has no clear control", () => {
  const { trigger } = setup({ value: "ada", disabled: true });
  expect(trigger()).toBeDisabled();
  fireEvent.click(trigger());
  expect(screen.queryByLabelText("Search students")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Clear/ })).not.toBeInTheDocument();
});
