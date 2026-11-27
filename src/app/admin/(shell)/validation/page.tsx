import { getAdminContext } from "@/lib/auth";
import { currentSchoolYear } from "@/lib/school-year";
import { db } from "@/db";
import { academicTerms } from "@/db/schema";
import { asc, desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import ValidationManager from "./validation-manager";

export const dynamic = "force-dynamic";
export const metadata = { title: "Semester Validation" };

export default async function ValidationPage({
  searchParams,
}: {
  searchParams: Promise<{ term?: string }>;
}) {
  const ctx = await getAdminContext();
  if (!ctx) redirect("/admin/login");
  const terms = await db.select().from(academicTerms)
    .orderBy(desc(academicTerms.schoolYear), asc(academicTerms.semester));
  const requested = Number((await searchParams).term);
  const selected = terms.find((term) => term.id === requested)
    ?? terms.find((term) => term.status === "open")
    ?? terms[0]
    ?? null;

  return (
    <ValidationManager
      terms={terms}
      initialTermId={selected?.id ?? null}
      csrfToken={ctx.csrfToken}
      defaultSchoolYear={currentSchoolYear()}
    />
  );
}
