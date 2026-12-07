import { redirect } from "next/navigation";
import { getAdminContext } from "@/lib/auth";
import VisualRegressionClient from "./client";

export const dynamic = "force-dynamic";

export default async function VisualRegressionPage() {
  const ctx = await getAdminContext();
  if (!ctx) redirect("/admin/login");

  return <VisualRegressionClient />;
}
