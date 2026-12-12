"use client";

import { RegionCrop } from "@/components/ui/exam-submission-renderer";
import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogHeader,
  DialogRoot,
  DialogTitle
} from "@/components/ui/dialog";
import { useScanImages } from "@/hooks/useScanImages";
import { Box, Button, Image, Spinner, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";

type PreviewProps = { scanId: number; examIndex: number; fullPage?: boolean };

function ScanImages({ scanId, examIndex, fullPage = false, retry }: PreviewProps & { retry: () => void }) {
  const target = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(fullPage);
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
  const { images, error, setError } = useScanImages(scanId, fullPage, visible);
  useEffect(() => {
    if (fullPage || !target.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [fullPage]);
  const fallback = !fullPage && images?.[0]?.region === null;
  const ready = images?.every((image) => loaded.has(image.url));
  return (
    <Box ref={target} minH="32px" width={fullPage ? "100%" : "160px"}>
      {error ? (
        <Box role="alert">
          <Text color="fg.error" fontSize="xs">
            Couldn&apos;t load the scan: {error}
          </Text>
          <Button size="xs" variant="outline" onClick={retry}>
            Retry
          </Button>
        </Box>
      ) : (
        <>
          {visible && !ready && <Spinner size="sm" aria-label="Loading scan" />}
          {/* CSS backgrounds do not report failures. Load each unique page once before revealing crops. */}
          {Array.from(new Set(images?.map((i) => i.url))).map((url) => (
            <Image
              key={url}
              src={url}
              alt={fullPage ? `Scanned page of exam #${examIndex + 1}` : fallback ? "First page of scan" : ""}
              display={(fullPage || fallback) && ready ? "block" : "none"}
              maxH={fallback ? "112px" : undefined}
              maxW="100%"
              onLoad={() => setLoaded((previous) => new Set(previous).add(url))}
              onError={() => setError("The image did not load.")}
            />
          ))}
          {!fullPage &&
            ready &&
            images?.map(({ url, page, region }) =>
              region ? (
                <Box
                  key={region.kind}
                  role="img"
                  aria-label={region.kind === "name" ? "Handwritten name" : "Handwritten student ID"}
                  mb={1}
                >
                  <RegionCrop url={url} page={page} region={region} />
                </Box>
              ) : null
            )}
        </>
      )}
    </Box>
  );
}

export function ScanPreview(props: PreviewProps) {
  const [attempt, setAttempt] = useState(0);
  return <ScanImages {...props} key={props.scanId + "-" + attempt} retry={() => setAttempt((n) => n + 1)} />;
}

export function ScanPreviewDialog({ scan, onClose }: { scan: PreviewProps | null; onClose: () => void }) {
  return (
    <DialogRoot
      open={!!scan}
      closeOnEscape
      onOpenChange={(d) => {
        if (!d.open) onClose();
      }}
      size="lg"
      scrollBehavior="inside"
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scan of exam #{(scan?.examIndex ?? 0) + 1}</DialogTitle>
        </DialogHeader>
        <DialogCloseTrigger />
        <DialogBody pb={4}>{scan && <ScanPreview {...scan} fullPage />}</DialogBody>
      </DialogContent>
    </DialogRoot>
  );
}
