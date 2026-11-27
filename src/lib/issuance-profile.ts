import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";

export type IssuanceAcademicProfile = {
  gradeLevel: string;
  trackStrand: string | null;
};

export function isValidIssuanceAcademicProfile(
  profile: IssuanceAcademicProfile,
): boolean {
  if (!(GRADE_LEVELS as readonly string[]).includes(profile.gradeLevel)) return false;
  const seniorHigh = profile.gradeLevel === "Grade 11" || profile.gradeLevel === "Grade 12";
  return seniorHigh
    ? typeof profile.trackStrand === "string" &&
        (TRACK_STRANDS as readonly string[]).includes(profile.trackStrand)
    : profile.trackStrand === null;
}
