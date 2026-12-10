"use client";

import type { ScanCategory } from "@/lib/exam/scanReview";
import { Badge } from "@chakra-ui/react";
import { LuLock } from "react-icons/lu";

/** The name staff see for each review category, wherever the screen shows one. */
export const SCAN_CATEGORY_LABELS: Record<ScanCategory, string> = {
  needs_attention: "Needs Attention",
  confident: "Confident",
  validated: "Validated",
  flagged: "Flagged",
  created: "Created"
};

const PALETTES: Record<ScanCategory, string> = {
  needs_attention: "orange",
  confident: "yellow",
  validated: "green",
  flagged: "red",
  created: "blue"
};

/** A scan's review category. Created carries a lock: its submission exists and its match can't change. */
export function ScanCategoryBadge({ category }: { category: ScanCategory }) {
  return (
    <Badge colorPalette={PALETTES[category]}>
      {category === "created" && <LuLock aria-hidden />}
      {SCAN_CATEGORY_LABELS[category]}
    </Badge>
  );
}
