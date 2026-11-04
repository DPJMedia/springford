import { notFound } from "next/navigation";
import { localRecapPreviewAllowed } from "@/lib/meeting-recaps/local-preview";
import LocalTestingClient from "./LocalTestingClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Local Meeting Recaps test lab", robots: { index: false, follow: false } };

export default async function LocalTestingPage() {
  if (!(await localRecapPreviewAllowed())) notFound();
  return <LocalTestingClient />;
}
