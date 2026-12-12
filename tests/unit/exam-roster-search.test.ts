import { filterRoster, type StudentOption } from "@/lib/exam/rosterSearch";

const option = (value: string, name: string | null, email: string | null): StudentOption => ({
  value,
  label: name ?? value,
  name,
  email
});

const roster: StudentOption[] = [
  option("p1", "Ada Lovelace", "ada@example.edu"),
  option("p2", "Dana Lee", "dana.lee@example.edu"),
  option("p3", "Dana Lee", "dlee2@example.edu"),
  option("p4", "José Núñez", "jose.nunez@example.edu"),
  option("p5", null, null)
];

const values = (options: StudentOption[]) => options.map((o) => o.value);

describe("filterRoster", () => {
  it("returns everyone, in order, for an empty or blank query", () => {
    expect(values(filterRoster(roster, ""))).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(values(filterRoster(roster, "   "))).toEqual(["p1", "p2", "p3", "p4", "p5"]);
  });

  it("finds a student by part of the name, ignoring case", () => {
    expect(values(filterRoster(roster, "lovel"))).toEqual(["p1"]);
    expect(values(filterRoster(roster, "ADA"))).toEqual(["p1"]);
  });

  it("finds a student by part of the email", () => {
    expect(values(filterRoster(roster, "dlee2"))).toEqual(["p3"]);
    expect(values(filterRoster(roster, "@example.edu"))).toEqual(["p1", "p2", "p3", "p4"]);
  });

  it("matches words in any order, and every word has to match", () => {
    expect(values(filterRoster(roster, "lee dana"))).toEqual(["p2", "p3"]);
    expect(values(filterRoster(roster, "dana dlee2"))).toEqual(["p3"]);
    expect(filterRoster(roster, "dana lovelace")).toEqual([]);
  });

  it("tells two students with the same name apart by email", () => {
    expect(values(filterRoster(roster, "dana lee"))).toEqual(["p2", "p3"]);
    expect(values(filterRoster(roster, "dana.lee@"))).toEqual(["p2"]);
  });

  it("ignores accents on Latin letters", () => {
    expect(values(filterRoster(roster, "jose nunez"))).toEqual(["p4"]);
    expect(values(filterRoster(roster, "josé"))).toEqual(["p4"]);
  });

  it("never matches the profile id, which is what a nameless student's label falls back to", () => {
    expect(filterRoster(roster, "p5")).toEqual([]);
  });

  it("only offers students it was given, so another course's students can't appear", () => {
    const thisCourse = [option("a", "Alice Course", "alice@one.edu")];
    expect(filterRoster(thisCourse, "bob")).toEqual([]);
  });

  it("returns nothing when no one matches", () => {
    expect(filterRoster(roster, "zzz")).toEqual([]);
  });
});
