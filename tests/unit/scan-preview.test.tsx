/** Ticket 08/09: render the actual preview, including image-load events and recovery without a database. */
import { ScanPreview } from "@/components/exam/ScanPreview";
import { ScanRegions } from "@/hooks/useScanImages";
import { loadScanPages, signScanPage, type IdentityRegion } from "@/lib/exam/scanReviewData";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

jest.mock("@/utils/supabase/client", () => ({ createClient: () => ({}) }));
jest.mock("@/lib/exam/scanReviewData", () => ({
  ...jest.requireActual("@/lib/exam/scanReviewData"),
  loadScanPages: jest.fn(),
  signScanPage: jest.fn()
}));

const pages = [{ image_path: "first.png", width: 1000, height: 1400 }];
const signedUrl = "https://example.test/signed/first.png";
const name = { kind: "name", page_number: 1, x: 0.1, y: 0.1, width: 0.5, height: 0.1 };
const sisId = { ...name, kind: "student_id", y: 0.2 };

const mockPages = jest.mocked(loadScanPages);
const mockSign = jest.mocked(signScanPage);

function renderPreview(regions: IdentityRegion[], fullPage = false) {
  return render(
    <ChakraProvider value={defaultSystem}>
      <ScanRegions.Provider value={async () => regions}>
        <ScanPreview scanId={7} examIndex={0} fullPage={fullPage} />
      </ScanRegions.Provider>
    </ChakraProvider>
  );
}

async function loadImage(container: HTMLElement) {
  const image = await waitFor(() => {
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    return img!;
  });
  fireEvent.load(image);
  return image;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPages.mockResolvedValue(pages);
  mockSign.mockResolvedValue({ url: signedUrl, error: null });
});

test("shows both identity crops and signs their shared page only once", async () => {
  const { container } = renderPreview([name, sisId]);
  await loadImage(container);
  expect(screen.getByRole("img", { name: "Handwritten name" })).toBeVisible();
  expect(screen.getByRole("img", { name: "Handwritten student ID" })).toBeVisible();
  expect(mockSign).toHaveBeenCalledTimes(1);
  expect(mockSign).toHaveBeenCalledWith(expect.anything(), "first.png");
});

test("shows the scaled first page when the template has no identity regions", async () => {
  const { container } = renderPreview([]);
  await loadImage(container);
  expect(screen.getByRole("img", { name: "First page of scan" })).toBeVisible();
  expect(screen.queryByRole("img", { name: /Handwritten/ })).not.toBeInTheDocument();
});

test("missing page, failed signing and broken image each allow retry until the full scan loads", async () => {
  mockPages.mockResolvedValueOnce([]);
  mockSign.mockResolvedValueOnce({ url: null, error: "Unavailable" });

  const { container } = renderPreview([name, sisId], true);
  expect(await screen.findByRole("alert")).toHaveTextContent("missing");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not sign");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  const image = await waitFor(() => {
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    return img!;
  });
  fireEvent.error(image);
  expect(await screen.findByRole("alert")).toHaveTextContent("The image did not load.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await loadImage(container);
  expect(screen.getByRole("img", { name: "Scanned page of exam #1" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
