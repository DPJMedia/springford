/** Keep account redirects on the current publication, including nested recovery links. */
export function safeReturnTo(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return fallback;
  if (/[\\\u0000-\u0020\u007f]/.test(value)) return fallback;
  try {
    const decoded = decodeURIComponent(value);
    if (decoded.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decoded)) return fallback;
    const url = new URL(value, "https://publication.invalid");
    if (url.origin !== "https://publication.invalid") return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

export function authPath(path: "/login" | "/signup" | "/forgot-password", returnTo: string) {
  return `${path}?${new URLSearchParams({ returnTo: safeReturnTo(returnTo) })}`;
}
