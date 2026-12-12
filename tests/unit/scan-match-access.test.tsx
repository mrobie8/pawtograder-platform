/** SCRUM-21 C2: the Scan & Match route inherits the server-side /manage layout guard. */
import ManageLayout from "@/app/course/[course_id]/manage/layout";
import { getEffectiveCourseIdentity } from "@/lib/ssrUtils";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

jest.mock("@/components/admin/AdminViewingBanner", () => ({ __esModule: true, default: () => null }));
jest.mock("@/lib/ssrUtils", () => ({ getEffectiveCourseIdentity: jest.fn() }));
jest.mock("next/headers", () => ({ headers: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((destination: string) => {
    throw new Error("Redirect: " + destination);
  })
}));

const mockIdentity = jest.mocked(getEffectiveCourseIdentity);
const mockHeaders = jest.mocked(headers);
const params = Promise.resolve({ course_id: "7" });
const content = <div>Scan &amp; Match</div>;

beforeEach(() => {
  jest.clearAllMocks();
  mockHeaders.mockResolvedValue(new Headers({ "X-User-ID": "test-user" }) as Awaited<ReturnType<typeof headers>>);
});

it.each(["instructor", "grader"] as const)("renders the staff route for a real %s", async (role) => {
  mockIdentity.mockResolvedValue({ realRole: role, isViewingAs: false } as Awaited<
    ReturnType<typeof getEffectiveCourseIdentity>
  >);
  await expect(ManageLayout({ children: content, params })).resolves.toBeDefined();
  expect(redirect).not.toHaveBeenCalled();
  expect(mockIdentity).toHaveBeenCalledWith(7, "test-user");
});

it.each([
  { realRole: "student", isViewingAs: false },
  { realRole: "instructor", isViewingAs: true }
])("redirects a non-staff or view-as-student identity", async (identity) => {
  mockIdentity.mockResolvedValue(identity as Awaited<ReturnType<typeof getEffectiveCourseIdentity>>);
  await expect(ManageLayout({ children: content, params })).rejects.toThrow("Redirect: /course/7");
});

it("redirects a user without a course identity", async () => {
  mockIdentity.mockResolvedValue(undefined);
  await expect(ManageLayout({ children: content, params })).rejects.toThrow("Redirect: /");
});

it("redirects a visitor who is not signed in", async () => {
  mockHeaders.mockResolvedValue(new Headers() as Awaited<ReturnType<typeof headers>>);
  await expect(ManageLayout({ children: content, params })).rejects.toThrow("Redirect: /");
  expect(mockIdentity).not.toHaveBeenCalled();
});
