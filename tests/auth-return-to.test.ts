import { describe, expect, it } from "vitest";
import { authPath, safeReturnTo } from "../lib/auth/returnTo";

describe("account return destinations", () => {
  it("preserves a recap destination and its query through account screens", () => {
    const destination = "/meeting-recaps/subscribe?checkout=canceled";
    expect(safeReturnTo(destination)).toBe(destination);
    expect(new URL(authPath("/signup", destination), "https://press.test").searchParams.get("returnTo")).toBe(destination);
  });
  it.each([
    "https://evil.test", "//evil.test", "/\\evil.test", "/%5cevil.test", "/%2fevil.test", "/\nevil.test", "/%0aevil.test", "javascript:alert(1)", "/%zz",
  ])("rejects unsafe destination %s", (destination) => {
    expect(safeReturnTo(destination, "/meeting-recaps/account")).toBe("/meeting-recaps/account");
  });
  it("normalizes same-publication paths without changing the origin", () => {
    expect(safeReturnTo("/account/../meeting-recaps/account#billing")).toBe("/meeting-recaps/account#billing");
    expect(safeReturnTo(null, "/profile")).toBe("/profile");
  });
});
