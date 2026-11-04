import { requireRecapReader } from "@/lib/meeting-recaps/require-reader";
import { RecapSubscriptionClient } from "@/components/meeting-recaps/RecapSubscriptionClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Subscribe to Meeting Recaps", robots: { index: false, follow: false } };

export default async function RecapSubscribePage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const user = await requireRecapReader("/meeting-recaps/subscribe");
  const params = await searchParams;
  return <RecapSubscriptionClient view="subscribe" email={user.email || ""} canceled={params.checkout === "canceled"} />;
}
