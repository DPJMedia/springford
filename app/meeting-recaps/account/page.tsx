import { requireRecapReader } from "@/lib/meeting-recaps/require-reader";
import { RecapSubscriptionClient } from "@/components/meeting-recaps/RecapSubscriptionClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your Meeting Recaps subscription", robots: { index: false, follow: false } };

export default async function RecapAccountPage() {
  const user = await requireRecapReader("/meeting-recaps/account");
  return <RecapSubscriptionClient view="account" email={user.email || ""} />;
}
