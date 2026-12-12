/** One student the Scan & Match picker can offer. `label` is what the picker shows; `name` and `email` are what it searches. */
export type StudentOption = {
  /** The student's private profile id. */
  value: string;
  label: string;
  name: string | null;
  email: string | null;
};

/** Lowercases and drops accents on Latin letters, so "jose" finds "José". Other scripts keep their marks. */
function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})[̀-ͯ]+/gu, "$1")
    .toLowerCase();
}

/**
 * The options that match what staff typed, in their original order (the roster's sort order).
 *
 * Every word typed must appear in the student's name or email, in any order, so "lee dana" finds
 * "Dana Lee" and "dana lee@" narrows to the one Dana Lee with that email. An empty query returns
 * every option. Only name and email are searched: the label can fall back to the profile id, and a
 * UUID must never match what someone types (#1270). The options are the current course's roster, so
 * a student from another course can't appear here.
 */
export function filterRoster<T extends Pick<StudentOption, "name" | "email">>(options: T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return options;
  return options.filter((option) => {
    const haystack = fold(`${option.name ?? ""} ${option.email ?? ""}`);
    return words.every((word) => haystack.includes(word));
  });
}
