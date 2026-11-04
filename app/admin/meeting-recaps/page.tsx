import { notFound } from "next/navigation";
import { loadTenantForPage } from "@/lib/tenant/loadTenantForPage";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
import MeetingRecapsDashboardClient from "./MeetingRecapsDashboardClient";

export const dynamic = "force-dynamic";

export default async function MeetingRecapsDashboardPage() {
  if (!recapsEnabled()) notFound();
  const tenant = await loadTenantForPage();
  if (!recapsEnabled(tenant.slug)) notFound();
  return <MeetingRecapsDashboardClient />;
}
