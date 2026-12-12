"use client";

import { PopoverContent } from "@/components/ui/popover";
import { filterRoster, type StudentOption } from "@/lib/exam/rosterSearch";
import { Box, Button, HStack, IconButton, Input, Popover, Spinner, Text } from "@chakra-ui/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LuChevronsUpDown, LuX } from "react-icons/lu";

/**
 * The Student column's picker for one scanned exam. A button shows who the exam is matched to; it
 * opens a searchable list in a popover on the page (a portal, so the table doesn't clip it).
 *
 * Keyboard: the search box has focus when the list opens. Up and Down move through the results,
 * Enter picks the highlighted one, Esc closes. A double-click on a result also picks it. Choosing the
 * student the exam already has changes nothing.
 */
export function RosterPicker({
  options,
  value,
  ariaLabel,
  disabled = false,
  loading = false,
  onChange
}: {
  options: StudentOption[];
  /** The profile id the exam is matched to, or null. */
  value: string | null;
  /** Names the button, for example "Student for exam #3". */
  ariaLabel: string;
  disabled?: boolean;
  loading?: boolean;
  /** Called with the chosen profile id, or null when the choice is cleared. Not called for the current student. */
  onChange: (profileId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;

  const results = useMemo(() => filterRoster(options, query), [options, query]);
  const selected = value ? options.find((o) => o.value === value) : undefined;

  // The highlight stays on a real result as the query narrows the list.
  useEffect(() => {
    setActive((i) => Math.min(i, Math.max(results.length - 1, 0)));
  }, [results.length]);

  // Keep the highlighted result in view while arrowing through a long list.
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open, results]);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    // Every opening starts fresh, with the current student highlighted if they are in the list.
    if (next) {
      setQuery("");
      setActive(
        Math.max(
          options.findIndex((o) => o.value === value),
          0
        )
      );
    }
  };

  const pick = (option: StudentOption | undefined) => {
    if (!option) return;
    setOpen(false);
    if (option.value !== value) onChange(option.value);
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Escape") {
      // Esc closes just the picker, even if another layer is open, and goes no further.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Enter") {
      // Enter here picks a student; it must not also reach a row or page shortcut.
      e.preventDefault();
      e.stopPropagation();
      pick(results[active]);
    }
  };

  const triggerText = selected
    ? selected.label
    : value
      ? // Matched to someone not (or not yet) in the roster list: say so, don't look empty.
        "Student not on the roster"
      : "Select student…";

  return (
    <HStack gap={1} width="100%" maxW="300px">
      <Popover.Root
        open={open}
        onOpenChange={(e) => changeOpen(e.open)}
        initialFocusEl={() => inputRef.current}
        positioning={{ placement: "bottom-start" }}
        lazyMount
        unmountOnExit
      >
        <Popover.Trigger asChild>
          <Button
            size="sm"
            variant="outline"
            flex="1"
            minW={0}
            justifyContent="space-between"
            role="combobox"
            aria-label={ariaLabel}
            aria-haspopup="listbox"
            aria-expanded={open}
            disabled={disabled}
          >
            <Text as="span" truncate color={value ? undefined : "fg.muted"} fontWeight="normal">
              {triggerText}
            </Text>
            {loading ? <Spinner size="xs" /> : <LuChevronsUpDown aria-hidden />}
          </Button>
        </Popover.Trigger>
        <PopoverContent width="380px" maxW="90vw" zIndex={2000}>
          <Popover.Body p={2}>
            <Input
              ref={inputRef}
              size="sm"
              aria-label="Search students"
              aria-controls={listId}
              aria-activedescendant={results.length > 0 ? optionId(active) : undefined}
              placeholder="Search by name or email…"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKeyDown}
            />
            <Box id={listId} role="listbox" aria-label="Students" mt={2} maxH="260px" overflowY="auto">
              {results.length === 0 ? (
                <Text fontSize="sm" color="fg.muted" px={2} py={1}>
                  No students match “{query.trim()}”.
                </Text>
              ) : (
                results.map((o, i) => (
                  <Box
                    key={o.value}
                    id={optionId(i)}
                    role="option"
                    aria-label={o.label}
                    aria-selected={o.value === value}
                    data-active={i === active ? "" : undefined}
                    px={2}
                    py={1}
                    rounded="sm"
                    cursor="pointer"
                    bg={i === active ? "bg.emphasized" : undefined}
                    _hover={{ bg: "bg.muted" }}
                    onClick={() => setActive(i)}
                    onDoubleClick={() => pick(o)}
                  >
                    <Text fontSize="sm" fontWeight={o.value === value ? "semibold" : undefined}>
                      {o.name ?? o.label}
                    </Text>
                    {o.email && (
                      <Text fontSize="xs" color="fg.muted">
                        {o.email}
                      </Text>
                    )}
                  </Box>
                ))
              )}
            </Box>
          </Popover.Body>
        </PopoverContent>
      </Popover.Root>
      {value && !disabled && (
        <IconButton size="2xs" variant="ghost" aria-label={`Clear ${ariaLabel}`} onClick={() => onChange(null)}>
          <LuX />
        </IconButton>
      )}
    </HStack>
  );
}
