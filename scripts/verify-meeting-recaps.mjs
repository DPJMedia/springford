/** HTTP story checks against the running isolated preview; never makes a Stripe payment. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const origin = "http://localhost:3310",
  db = "http://127.0.0.1:54421";
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
class Browser {
  cookies = new Map();
  async request(path, body, method = body ? "POST" : "GET") {
    const response = await fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0];
      const equal = pair.indexOf("=");
      this.cookies.set(pair.slice(0, equal), pair.slice(equal + 1));
    }
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data };
  }
  async read(n) {
    const response = await this.request("/api/meeting-recaps/read", {
      articleId: id(n),
    });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  }
}
const guest = new Browser();
assert.equal((await guest.read(101)).mode, "free");
assert.equal((await guest.read(101)).mode, "free");
const locked = await guest.read(102);
assert.equal(locked.mode, "locked");
assert.ok(!JSON.stringify(locked.article).includes("You have reached the end"));
assert.equal(locked.settings.report_email, "news@dpjmedia.com");
const blocked = await guest.request("/api/admin/meeting-recaps");
assert.equal(blocked.status, 401);
// Create a disposable account only in the loopback auth adapter, then supply its SDK-compatible session cookie.
const email = "verification-" + randomUUID() + "@local.press";
const signed = await fetch(db + "/auth/v1/signup", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password: "LocalVerification!26" }),
}).then((r) => r.json());
assert.ok(signed.user?.id);
guest.cookies.set(
  "sb-127-auth-token",
  "base64-" + Buffer.from(JSON.stringify(signed)).toString("base64url"),
);
assert.equal((await guest.read(102)).mode, "locked");
assert.equal((await guest.read(101)).mode, "free");
const billing = await guest.request("/api/meeting-recaps/status");
assert.equal(billing.status, 200);
assert.equal(billing.data.billingMode, "test");
assert.equal(billing.data.subscription, null);
const simulated = await guest.request("/api/meeting-recaps/local-checkout", {});
assert.equal(simulated.status, 404, "Simulated billing must be off by default");
if (!billing.data.billingConfigured) {
  const checkout = await guest.request("/api/meeting-recaps/checkout", {});
  assert.equal(checkout.status, 503);
  assert.ok(!checkout.data.url, "Unconfigured billing must not grant access");
}
const premium = new Browser();
assert.equal((await premium.request("/api/meeting-recaps/local-scenario", {scenario: "premium"})).status, 200);
assert.equal((await premium.read(102)).mode, "subscriber");
assert.equal(
  (
    await premium.request("/api/meeting-recaps/local-publication", {
      publication: "phoenixville",
    })
  ).status,
  200,
);
assert.equal((await premium.read(105)).mode, "subscriber");
const ordinary = await premium.request("/article/free-local-news-203");
assert.equal(ordinary.status, 200);
assert.ok(ordinary.data.includes("Local news stays open"));
assert.ok(!ordinary.data.includes("Stay in the room."));
const editor = new Browser();
assert.equal(
  (
    await editor.request("/api/meeting-recaps/local-scenario", {
      scenario: "editor",
    })
  ).status,
  200,
);
const dashboard = await editor.request("/api/admin/meeting-recaps");
assert.equal(dashboard.status, 200);
assert.ok(Number.isInteger(dashboard.data.totals.subscribe_click));
assert.ok(Number.isInteger(dashboard.data.totals.subscription_completed));
assert.ok(dashboard.data.subscription_completions);
const userDashboard = await guest.request("/api/admin/meeting-recaps");
assert.equal(userDashboard.status, 403);
const anonRows = await fetch(
  db + "/rest/v1/articles?select=id,content&sections=cs.%7Bmeeting-recaps%7D",
).then((r) => r.json());
assert.deepEqual(anonRows, []);
const html = await new Browser().request(
  "/article/spring-city-meeting-recap-2026-10-17",
);
assert.ok(!html.data.includes("You have reached the end of this sample recap"));
console.log(
  "PASS: guest allowance, reread, body redaction, correction address, login/guest merge, disabled simulated billing, safe checkout configuration, cross-publication premium access, ordinary news, analytics, staff boundaries, public database access and server-rendered preview.",
);
