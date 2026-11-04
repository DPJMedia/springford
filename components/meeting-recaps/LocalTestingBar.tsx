import { localRecapPreviewAllowed } from "@/lib/meeting-recaps/local-preview";
import { LocalTestingBarClient } from "./LocalTestingBarClient";

export async function LocalTestingBar() {
  if (!(await localRecapPreviewAllowed())) return null;
  return <LocalTestingBarClient />;
}
