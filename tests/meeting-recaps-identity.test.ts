import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  value: "", get: vi.fn(), set: vi.fn(), getUser: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.get, set: mocks.set }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
import { isLocalRecapSandbox, METER_COOKIE, recapIdentity, validLocalRequest } from "../lib/meeting-recaps/server";

const secret = "identity-unit-test-key-with-at-least-thirty-two-characters";
const reader = "10000000-0000-4000-8000-000000000012";
const signature = (id: string) => createHmac("sha256", secret).update("recap-reader:" + id).digest("base64url");
const hash = (id: string) => createHash("sha256").update(id).digest("hex");
function isolate() {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("MEETING_RECAPS_LOCAL_SANDBOX", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54421");
  for (const variable of ["VERCEL", "CI", "NETLIFY"]) vi.stubEnv(variable, "");
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.value = "";
  isolate();
  vi.stubEnv("MEETING_RECAP_COOKIE_SECRET", secret);
  mocks.get.mockImplementation((name: string) => name === METER_COOKIE && mocks.value ? { name, value: mocks.value } : undefined);
  mocks.set.mockImplementation((name: string, value: string) => { if (name === METER_COOKIE) mocks.value = value; });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("signed Meeting Recaps reader identity", () => {
  it("recognizes a valid signed cookie without resetting its stable meter", async () => {
    mocks.value = `${reader}.${signature(reader)}`;
    const identity = await recapIdentity();
    expect(identity).toEqual({ user: null, guestHash: hash(reader), subject: `guest:${hash(reader)}` });
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    expect(await recapIdentity()).toEqual(identity);
  });
  it("uses the verified account ID while retaining the guest hash for a meter merge", async () => {
    mocks.value = `${reader}.${signature(reader)}`;
    const user = { id: "10000000-0000-4000-8000-000000000099", email: "reader@local.press" };
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    expect(await recapIdentity()).toEqual({ user, guestHash: hash(reader), subject: `user:${user.id}` });
  });
  it.each([
    ["unsigned", reader],
    ["forged", `${reader}.${"A".repeat(43)}`],
    ["short signature", `${reader}.a`],
    ["Unicode signature", `${reader}.${"😀".repeat(43)}`],
    ["Unicode identifier", `${"🚀".repeat(18)}.${"A".repeat(43)}`],
    ["empty identifier", `.${"A".repeat(43)}`],
    ["malformed", "not-a-reader-cookie"],
  ])("rotates a %s cookie without throwing or spending a different identity", async (_name, value) => {
    mocks.value = value;
    const identity = await recapIdentity();
    expect(mocks.set).toHaveBeenCalledTimes(1);
    const [id, signed] = mocks.value.split(".");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id).not.toBe(reader);
    expect(signed).toBe(signature(id));
    expect(identity.guestHash).toBe(hash(id));
    expect(identity.subject).toBe(`guest:${hash(id)}`);
    expect(await recapIdentity()).toEqual(identity);
    expect(mocks.set).toHaveBeenCalledTimes(1);
  });
  it("sets browser-only, same-site meter cookie protections for development", async () => {
    await recapIdentity();
    expect(mocks.set).toHaveBeenCalledWith(METER_COOKIE, expect.any(String), {
      httpOnly: true, sameSite: "lax", secure: false, path: "/", maxAge: 31536000,
    });
  });
  it("always makes the meter cookie secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await recapIdentity();
    expect(mocks.set.mock.calls[0][2]).toMatchObject({ secure: true, httpOnly: true, sameSite: "lax" });
  });
  it.each(["", "too-short"])("requires its dedicated signing key even when a service credential exists (%s)", async (key) => {
    vi.stubEnv("MEETING_RECAP_COOKIE_SECRET", key);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-is-not-a-meter-secret-and-must-never-be-used");
    await expect(recapIdentity()).rejects.toThrow(/dedicated.*cookie secret/);
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});

describe("isolated local recap demo boundaries", () => {
  it("allows the isolated development database and loopback request hosts", () => {
    expect(isLocalRecapSandbox()).toBe(true);
    for (const origin of ["http://localhost:3310", "http://127.0.0.1:3310", "http://[::1]:3310"]) {
      expect(validLocalRequest(new Request(origin + "/local-testing"))).toBe(true);
    }
  });
  it("rejects production, hosted execution and a disabled sandbox", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(isLocalRecapSandbox()).toBe(false);
    isolate();
    for (const variable of ["VERCEL", "CI", "NETLIFY"]) {
      vi.stubEnv(variable, "1");
      expect(isLocalRecapSandbox()).toBe(false);
      vi.stubEnv(variable, "");
    }
    vi.stubEnv("MEETING_RECAPS_LOCAL_SANDBOX", "0");
    expect(isLocalRecapSandbox()).toBe(false);
    expect(validLocalRequest(new Request("http://localhost:3310/local-testing"))).toBe(false);
  });
  it.each([
    "https://live-project.supabase.co", "http://localhost.attacker.test:54421", "http://127.0.0.1.attacker.test:54421", "http://192.168.1.2:54421",
  ])("rejects a database outside the loopback sandbox: %s", (url) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
    expect(isLocalRecapSandbox()).toBe(false);
  });
  it.each([
    "https://www.springford.press", "http://localhost.attacker.test:3310", "http://127.0.0.2:3310", "http://192.168.1.2:3310",
  ])("rejects a non-loopback request despite local database settings: %s", (origin) => {
    expect(validLocalRequest(new Request(origin + "/api/meeting-recaps/local-scenario"))).toBe(false);
  });
  it("rejects malformed request URLs without throwing", () => {
    expect(validLocalRequest({ url: "not a URL" } as Request)).toBe(false);
  });
});
