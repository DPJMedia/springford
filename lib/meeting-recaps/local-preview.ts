import "server-only";
import { headers } from "next/headers";
import { isLocalRecapSandbox } from "./server";

/** Demo account controls may only render from the isolated loopback sandbox. */
export async function localRecapPreviewAllowed() {
  if (!isLocalRecapSandbox()) return false;
  const h = await headers();
  try {
    const url = new URL(`http://${h.get("host") || ""}`);
    return !url.username && !url.password && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}
