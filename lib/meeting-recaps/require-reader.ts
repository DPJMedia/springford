import "server-only";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authPath } from "@/lib/auth/returnTo";
import { recapsEnabled } from "./shared";
import { loadTenantForPage } from "@/lib/tenant/loadTenantForPage";

export async function requireRecapReader(returnTo: string) {
  if (!recapsEnabled()) notFound();
  const tenant = await loadTenantForPage();
  if (!recapsEnabled(tenant.slug)) notFound();
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) redirect(authPath("/login", returnTo));
  return user;
}
