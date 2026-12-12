"use client";

import {
  identityViews,
  loadIdentityRegions,
  loadScanPages,
  signScanPage,
  type IdentityRegion,
  type ScanPage
} from "@/lib/exam/scanReviewData";
import { createClient } from "@/utils/supabase/client";
import { createContext, useContext, useEffect, useState } from "react";

// Shared across every batch and dialog on the exam page. Concurrent readers share the first request.
export function identityLoader(examId: number) {
  let pending: Promise<IdentityRegion[]> | undefined;
  return () =>
    (pending ??= loadIdentityRegions(createClient(), examId).catch((error) => {
      pending = undefined;
      throw error;
    }));
}
export const ScanRegions = createContext<ReturnType<typeof identityLoader> | null>(null);

type ScanImage = { page: ScanPage; region: IdentityRegion | null; url: string };

export function useScanImages(scanId: number, fullPage: boolean, visible: boolean) {
  const regions = useContext(ScanRegions);
  const [images, setImages] = useState<ScanImage[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!visible || !regions) return;
    let current = true;
    async function load(getRegions: NonNullable<typeof regions>) {
      const client = createClient();
      const [template, pages] = await Promise.all([getRegions(), loadScanPages(client, scanId)]);
      if (!current) return;
      const signed = new Map<string, ReturnType<typeof signScanPage>>();
      const results = await Promise.all(
        identityViews(template, fullPage).map(async ({ pageNumber, region }) => {
          const page = pages[pageNumber - 1];
          if (!page?.image_path) throw new Error("Scanned page " + pageNumber + " is missing.");
          const request = signed.get(page.image_path) ?? signScanPage(client, page.image_path);
          signed.set(page.image_path, request);
          const { url, error } = await request;
          if (!url) throw new Error("Could not sign the scan URL: " + error);
          return { url, page, region };
        })
      );
      if (current) setImages(results);
    }
    void load(regions).catch((e) => {
      if (current) setError(e instanceof Error ? e.message : "Could not retrieve the scan.");
    });
    return () => {
      current = false;
    };
  }, [regions, scanId, fullPage, visible]);
  return { images, error, setError };
}
