# Meeting Recaps rollout and verification

> Release update (November 4, 2026): the owner has authorized deployment and live subscriptions. The October 25 status below describes the earlier local review. Production activation is being verified as part of the current release.

This update remains unpublished while the owner reviews it locally. The owner authorized live catalog and billing-portal configuration in the verified DPJ Stripe account only; that setup created no charges or customer subscriptions. A push, deployment, remote database rollout and customer payment test have not been authorized.

Prepared live objects:

| Object | Verified identifier |
| --- | --- |
| Meeting Recaps product | `prod_VVZWHGO2hAHJBm` |
| $4.99/month price | `price_1UUYNQHh4m5wPm4XM4CwONpR` |
| Meeting Recaps portal configuration | `bpc_1UUYNQHh4m5wPm4X7jj2YWVa` |

The setup record is stored in ignored `.local-meeting-recaps/stripe-live-setup.json`. These are catalog identifiers, not credentials. The local launcher still forces test mode, has no test key, and cannot complete real Stripe Checkout. The owner declined supplying a test key. Unit/database/mocked integration checks do not establish actual payment, hosted portal or webhook delivery success. Do not report these external checks as completed.

## Isolated local testing

Run `npm run dev:recaps`, then open `http://localhost:3310/local-testing`. The launcher copies source into a temporary runtime and uses the local PGlite database on loopback. It does not copy live environment files. Its publication switch previews Spring-Ford and Phoenixville on one origin, using fictional content and local test accounts.

If the owner later chooses to perform real **Stripe test-mode** checkout, populate the ignored project file `.env.recap-test.local` with the dedicated Meeting Recaps test key and the signing secret from the test webhook forwarder. The launcher accepts only the two dedicated credentials below and rejects a live key. Restart the launcher after changing that file. Never paste credentials into source, screenshots, logs, or a commit. Without the test key, article and account previews remain available; real test checkout cannot complete.

```dotenv
MEETING_RECAPS_STRIPE_SECRET_KEY=sk_test_REPLACE_IN_IGNORED_FILE
MEETING_RECAPS_STRIPE_WEBHOOK_SECRET=whsec_REPLACE_IN_IGNORED_FILE
```

Forward Stripe test webhook events to `http://localhost:3310/api/webhooks/meeting-recaps`. The webhook secret must belong to that exact forwarder or endpoint. The existing donation webhook is a separate integration. Passing local SQL tests alone does not exercise Stripe authentication, actual test Checkout, the billing portal, or network retries.

## Deployment configuration

| Setting | Purpose |
| --- | --- |
| `NEXT_PUBLIC_MEETING_RECAPS_ENABLED=1` | Application feature rollout flag. It is a Next public/build setting, so its initial change requires a build/deployment. Keep it off until the database and staged application are ready together. |
| `MEETING_RECAP_COOKIE_SECRET` | Dedicated random secret of at least 32 characters. Stable across instances and deployments; never reuse a Supabase service key. Rotating it starts new anonymous meters. |
| `MEETING_RECAPS_STRIPE_MODE=test` or `live` | Test is the default and is forced by the local launcher. A later approved deployed release must explicitly match the database/catalog mode; live catalog setup alone has not switched the local runtime to live. |
| `MEETING_RECAPS_STRIPE_SECRET_KEY` | Dedicated Stripe secret/restricted key whose mode matches the setting. There is deliberately no fallback to the donation `STRIPE_SECRET_KEY`. |
| `MEETING_RECAPS_STRIPE_WEBHOOK_SECRET` | Signing secret for `/api/webhooks/meeting-recaps`, separate from `STRIPE_WEBHOOK_SECRET` used by donations. |
| `MEETING_RECAPS_PREVIEW_ORIGINS` | Optional comma-separated HTTPS preview origins allowed for Checkout/portal return URLs. Use exact controlled origins. Public site origins come from tenant domains. |
| Supabase URL, anonymous key and service key | Existing environment-specific Supabase configuration. Use an isolated test/staging database for remote testing; keep the service key server-only. |

Do not set `MEETING_RECAPS_LOCAL_SANDBOX` or `NEXT_PUBLIC_LOCAL_RECAPS_SANDBOX` on staging or production. Local account shortcuts and synthetic checkout reject production/hosting environments and require the loopback database. Do not expose the local database adapter or its synthetic credentials to the internet.

The server setting and the database billing mode must agree. A test entitlement must not unlock content after a later switch to live billing. Customers are mapped separately by `(user_id, stripe_livemode)`. The dedicated subscription ledger is independent of existing support/donation subscriptions.

## Database and publication setup order

1. Test the migration against a recent staging schema with the same auth roles, grants and existing row policies. Retain a database backup and record the current tenant section configuration and newsletter access rules.
2. Apply `supabase/migrations/20261025000000_meeting_recaps.sql` before enabling the application feature. Never apply `supabase/local/meeting_recaps.sql` remotely: it is a local-only enabling override. The production migration creates schema and functions with safe defaults, preserves existing rows, and does not enroll or charge anyone.
3. Before release activation, confirm that the singleton `meeting_recap_settings` row has `enabled=false`, `articles_free=false`, and `billing_livemode=false`. The public settings row is readable, but browser updates are revoked. Trusted settings updates use the version-fenced service RPC `update_meeting_recap_settings`; concurrent stale updates fail instead of overwriting a newer price.
4. Provision deployment-specific credentials and the dedicated signed webhook without changing donation configuration. Local test billing is still unconfigured; an external payment/portal/webhook acceptance run has not happened. Catalog/portal objects above are already prepared in live mode. `enabled` means **accept new subscriptions**, not revoke existing reader access. Keep purchases paused until the owner approves accepting subscriptions.
5. Deploy the reviewed code/environment only after owner authorization, then perform smoke checks before exposing menus or accepting subscriptions. The migration can precede deployment, but release activation must follow the verified deployment. Use `supabase/rollout/meeting_recaps_enable.sql` as the coordinated operational step. It is outside automatic migration discovery, fails closed with placeholders, and must not be run now. Record the full deployed commit and explicit owner approval, matching Stripe mode/product/price, and the verified amount in a reviewed working copy. It atomically preserves both tenant section lists/metadata, appends or normalizes Meeting Recaps, and sets the catalog/rollout fields. Its default keeps `enabled=false`; enabling paid signups is a separate explicit choice. Reapplying identical values does not duplicate sections or bump the settings version.
6. Coordinate the application feature flag with `articles_free=true`. This database field makes ordinary published newsletter articles free to direct public queries, matching the application behavior when the feature is enabled. It is deliberately separate from the subscription pause switch. Staff-only articles remain private. Recap bodies remain protected regardless of either setting or the application flag.
7. Add `{ "slug": "meeting-recaps", "label": "Meeting Recaps" }` to the real Spring-Ford and Phoenixville tenant section lists in the desired navigation/homepage order. Preserve existing sections and any other stored section metadata. Coordinate this with the enabled application to avoid linking to an unavailable section. The real tenant slugs are `spring-ford` and `phoenixville-press` (domain `phoenixville.press`); the local demo uses the alias `phoenixville`. The operational script targets those exact production slugs. The local seed has this configuration; the production migration does not change live tenant menus.
8. Publish only reviewed real recaps, with meeting town/date and the Meeting Recaps section selected. A recap can also be assigned to a town section. Cross-post through the existing workflow so copies retain one logical `recap_group_id` and do not consume a second free allowance.

Do not change `articles_free` through an untrusted public/browser write. Enabling it is a coordinated rollout action performed by the owner/service administrator. Editing price/free allowance in the dashboard does not require rebuilding the site.

## Access boundary checks

Perform these checks with real staging Supabase roles and browser/network tools, not only the local compatibility adapter:

- Anonymous and ordinary authenticated direct `articles` queries cannot obtain recap bodies, even with newsletter subscription status or guessed article IDs. `article_previews` exposes metadata only. The paid reader endpoint must not send full content in HTML, React payloads, structured data, locked JSON responses, search results or preview modals.
- Meter, read, billing, checkout and analytics tables have RLS, and anonymous/authenticated roles cannot insert entitlements/events or invoke service-only reconciliation/administration RPCs. A reader cannot use another user's account ID to gain access.
- One unique recap unlocks once; rereading it does not consume another allowance. Requesting several new recaps simultaneously does not overspend the allowance. Guest usage merges into the signed-in account. Cross-posted copies count once. A paid account unlocks both tenants and does not spend free reads.
- Unpublished, scheduled-for-the-future and staff-only content stays private. Staff access remains tenant scoped; super-admin access remains explicit. Full paid responses are private and uncached.
- Ordinary news remains free after rollout, with its existing ads and functionality. Verify both publications, town sections, homepage blocks, mobile layout, author links and publishing/cross-posting.

The meter locks guest/account rows in a consistent order and serializes updates. Settings changes are read consistently with meter decisions. Existing free grants survive a later reduction in the allowance; there is no monthly reset of the free allowance.

## Checkout, lifecycle and analytics acceptance

The following is an acceptance plan, not a record of completed external checks. Prefer a new local/staging reader account with real Stripe **test mode**. No test key was provided, so these actual provider checks are currently unperformed. Do not substitute an unapproved live charge; if the owner chooses a live acceptance path, agree on its exact customer/payment scope separately before executing it.

1. Open one recap signed out, reopen it, then open a different recap. Confirm teaser/paywall behavior and the displayed configurable price. Sign in and confirm that the first free read is not reset. Repeat in a separate browser for a new free-account scenario.
2. Complete Stripe test Checkout and confirm the success page, entitlement and `subscription_completed` funnel event. Confirm the same account reads recaps on both publications. Test a canceled checkout and a payment requiring authentication or failing; a success URL alone must not grant access.
3. Verify dedicated signed webhook delivery to `/api/webhooks/meeting-recaps`. It handles Checkout completion, subscription lifecycle, and invoice/payment events, retrieves authoritative Stripe state, verifies purpose/ownership/mode/price, and atomically reconciles the entitlement. A per-account/mode synchronization lease serializes authoritative retrieval and fences expired workers, so an old triggering event can still reconcile fresh current state safely. Duplicate and out-of-order events must not roll access back or duplicate conversions. Wrong signatures/modes and support donations must not grant recap access.
4. Open multiple subscribe requests together and retry after a lost response. A database checkout lease and a stable Stripe idempotency attempt reuse one open Checkout Session. An ambiguous outcome keeps the same attempt/price; a lease expiry does not automatically authorize another subscription. Recovery older than the Stripe idempotency window requires reconciliation/review before creating a new session.
5. Verify billing portal invoice/payment-method views and cancellation at period end. Access remains through the paid period, then expires. Verify renewal extends access only from a confirmed paid period; failures, immediate termination, missed webhook repair and account ownership checks behave correctly.
6. Change the monthly price in the dashboard. A matching new Stripe price must be created/validated before displaying the new amount. Existing subscribers keep their agreed price. When a reader starts checkout again after a price change, the implementation expires an old open session and creates/reuses one at the current verified price; it never edits an existing subscriber’s recurring amount. No bulk migration or increase of current subscriber charges is performed.
7. Verify network analytics for super-admins and publication-only analytics for tenant staff, including time filters and histories larger than 5,000 events. Main funnel totals are distinct tracked readers; event counts are separate. Test/live/local subscription conversions are broken out so simulated purchases are not mistaken for live revenue.
8. Test existing donation checkout, donor profile and webhook flows as a regression check. Meeting Recaps billing must neither alter donor subscription fields nor send donation receipts for recap payments.

Run `npm run typecheck`, feature lint checks, `npm test`, and a production build with safe staging configuration. Build success does not replace browser, webhook, access-control and cancellation checks. Inspect real staging request/response logs without logging keys, cookies, full protected bodies or payment data.

## Accounts across the two sites

Both publications use the same Supabase user identity and one network entitlement. The same account can sign in separately on Spring-Ford and Phoenixville to unlock both; different account emails/user IDs are not automatically merged. Configure allowed signup/verification/recovery/OAuth return URLs for both domains and explicitly test those flows. The local publication switch does not prove cross-domain authentication.

Session cookies and anonymous meter cookies are host scoped. Automatic single sign-on between the separate publication domains is not claimed. A signed-out visitor can receive a new anonymous allowance in another browser, on the other domain, or after clearing cookies. Signing into the same account consolidates account usage. Do not promise an absolute one-per-person anonymous limit or introduce fingerprinting to enforce one.

## Retention and rollback

The signed anonymous cookie lasts one year and identifies a random browser value, not an email address. The database stores its hash for metering. Signed-in meter/event subjects reference the user UUID. Treat this as reader/account data under the site's privacy policy; restrict raw exports to authorized staff. Decide and document event/audit retention and account-deletion handling before long-term analytics accumulation. Do not routinely delete free-read rows as log cleanup: that would reset allowances. Stripe billing records have their own retention rules.

Cancel/end Meeting Recaps billing before deleting an account. A scheduled period-end cancellation still has an active subscription until that period ends, so account deletion remains blocked. All pending or unexpired Checkout Sessions must be verified as expired/terminal before deletion; an expired processing lease with an unknown Stripe outcome is still pending. The deletion endpoint authorizes a super-admin before service lookups and returns 409 for these cases. It never cancels a live subscription automatically.

A service-only account-closure fence shares the checkout account lock, closing the gap between checking billing and deleting Auth data. If deletion fails before any removal, only that attempt can release its fence. If an avatar/app/Auth removal may already have occurred, the fence stays closed and the API reports an unfinished cleanup instead of claiming success. An administrator must reconcile the account/provider state before retrying or reopening checkout. Successful Auth deletion cascades the marker and billing mappings. These guards have been tested with local fixtures/mocks; no real accounts were deleted to validate them.

For a billing incident, set `enabled=false` first to pause new purchases while retaining current reader access. Keep the dedicated webhook running so cancellations, payments and expirations reconcile. If rollback requires hiding the feature, turn off the application flag with a controlled application rollback and remove/hide new navigation entries. Keep the recap RLS protections, entitlement ledger, webhook data and signing secret; do not revert to a policy that publicly exposes recap bodies.

Restore `articles_free=false` only if intentionally restoring the previous newsletter restrictions. Leave data tables and idempotency records intact for recovery and avoid rerunning local seed/bootstrap SQL on a remote database. The live catalog/portal setup is already authorized and completed, but switching a deployed website to accept live subscriptions still requires the later owner-approved rollout: configure dedicated live credentials/webhook and matching database mode/price, verify mode isolation, and never reuse test customer IDs as live customers.

No push, deployment, remote migration or live billing switch is authorized by this checklist itself.
