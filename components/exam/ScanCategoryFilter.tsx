"use client";

import type { CategoryFilter } from "@/hooks/useScanReview";
import { SCAN_CATEGORIES, type ScanCategory } from "@/lib/exam/scanReview";
import { Button, Wrap } from "@chakra-ui/react";
import { SCAN_CATEGORY_LABELS } from "./ScanCategoryBadge";

/** Buttons that narrow the review table to one category, each showing how many scans are in it. */
export function ScanCategoryFilter({
  value,
  counts,
  total,
  onChange
}: {
  value: CategoryFilter;
  counts: Record<ScanCategory, number>;
  total: number;
  onChange: (filter: CategoryFilter) => void;
}) {
  const options: { filter: CategoryFilter; label: string; count: number }[] = [
    { filter: "all", label: "All", count: total },
    ...SCAN_CATEGORIES.map((c) => ({ filter: c, label: SCAN_CATEGORY_LABELS[c], count: counts[c] }))
  ];
  return (
    <Wrap role="group" aria-label="Show exams by category" gap={1}>
      {options.map(({ filter, label, count }) => (
        <Button
          key={filter}
          size="xs"
          variant={value === filter ? "solid" : "outline"}
          aria-pressed={value === filter}
          onClick={() => onChange(filter)}
        >
          {label} ({count})
        </Button>
      ))}
    </Wrap>
  );
}
