import { requireRecapReader } from "@/lib/meeting-recaps/require-reader";
import { RecapSubscriptionClient } from "@/components/meeting-recaps/RecapSubscriptionClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Meeting Recaps checkout confirmation", robots: { index: false, follow: false } };

export default async function RecapSuccessPage({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id } = await searchParams;
  const sessionId = typeof session_id === "string" && /^cs_(test_|live_)?[a-zA-Z0-9_]{8,255}$/.test(session_id) ? session_id : undefined;
  const returnPath = "/meeting-recaps/success" + (sessionId ? `?${new URLSearchParams({ session_id: sessionId })}` : "");
  const user = await requireRecapReader(returnPath);
  return <RecapSubscriptionClient view="success" email={user.email || ""} sessionId={sessionId} />;
}
