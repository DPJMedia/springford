# Meeting Recaps local preview

Run `npm run dev:recaps` from the project, keep its terminal running, and open `http://localhost:3310/local-testing`. The launcher copies current source into `/private/tmp/news-site-recaps-preview`, excludes live environment files, uses local-only Supabase credentials, and starts PostgreSQL/PGlite on port 54421 and Next.js on port 3310. Missing packages are restored from the lockfile when necessary, which needs internet access. Static assets remain linked to the project. Restart the launcher to copy newer source changes into the preview. Saved local database files live in `/private/tmp/press-meeting-recaps-data`.

## Reader and editor scenarios

Use separate browsers or browser profiles for signed-out, free-account and premium-account scenarios. The test lab can switch accounts with one click:

| Scenario | Local account |
| --- | --- |
| Signed-out reader | Select Guest in the test lab |
| Free reader | `reader@local.press` |
| Premium reader | `premium@local.press` |
| Editor/super-admin | `editor@local.press` |

The synthetic local-only password is `RecapsLocal!26`. The premium fixture already has a local entitlement, so unlimited-reader access can be reviewed without creating a Stripe subscription. Guest switching resets that browser's anonymous cookie; switching to the free account retains its saved reads. Sample stories are fictional, and local email delivery is disabled.

The yellow publication switch changes between Spring-Ford and Phoenixville on the same local origin. One account entitlement covers both. A cross-posted recap retains one logical recap ID, so reading its copy does not consume another free allowance. Guest reads merge into an account when it reads a recap after signing in. On the real sites, the same account signs in separately on each domain; automatic cross-domain sign-on is not implemented.

The preview includes dedicated recap publishing/editing, multiple section assignment, homepage/navigation entries, automatic town/date thumbnails, normal article layout and advertising, a configurable one-recap allowance and $4.99 monthly default, teaser/paywall, corrections to `news@dpjmedia.com`, disclaimer, account/billing pages and full-history funnel analytics. Price/free-count changes use versioned settings; an actual price change requires validated Stripe configuration, while existing subscribers retain their agreed price.

## Current billing status

The production billing implementation is now present: dedicated Stripe Checkout, customer mapping, paid-invoice entitlement reconciliation, signed lifecycle webhooks, a customer portal, cancellation at period end, duplicate-checkout recovery, synchronization leases, and separate test/live modes. This replaces the earlier prototype's simulated purchase flow. Demo premium access remains a local test fixture, not proof of payment.

**Local billing stays in test mode, but no Stripe test key is configured.** The owner declined supplying one. Therefore real test Checkout, an actual payment, hosted billing-portal use and real webhook delivery have not been exercised end to end. Without a test key, the local preview remains useful for articles, accounts, admin work, meters and seeded premium access; checkout reports that test billing is not configured. Unit/database tests use controlled fixtures and mocked Stripe responses.

If the owner later chooses to exercise Stripe test Checkout, put the dedicated test key and local-forwarder signing secret in ignored `.env.recap-test.local`, then restart the launcher. The launcher accepts only the dedicated credentials and rejects a live key. It never loads the existing donation billing key or copies live catalog credentials into the local runtime.

The owner separately authorized live **catalog and portal configuration only** in the verified DPJ Stripe account. These objects have been prepared:

- Product: `prod_VVZWHGO2hAHJBm`
- $4.99/month price: `price_1UUYNQHh4m5wPm4XM4CwONpR`
- Portal configuration: `bpc_1UUYNQHh4m5wPm4X7jj2YWVa`

Their setup record is in ignored `.local-meeting-recaps/stripe-live-setup.json`. These identifiers are not API credentials. Catalog setup created no customer subscriptions or charges and did not publish the website update. The owner has not authorized a push, deployment, remote database rollout, or a customer payment test.

## Database and verification

The local database uses the actual production schema/policies in `supabase/migrations/20261025000000_meeting_recaps.sql`. `supabase/local/meeting_recaps.sql` is only an explicit local enabling override; never apply it remotely. The loopback Supabase-compatible adapter implements the REST/auth subset needed by this preview, with PostgreSQL RLS and service-only access functions. Its public development credentials are unsuitable for hosting or production.

Run `npm run typecheck`, feature lint checks and `npm test`. Database tests cover free reads/rereads, hidden-body redaction, guest/account stitching, shared entitlements, expiry, mode isolation, settings races, privileged access, cross-post identity, thumbnails, historical analytics and checkout/synchronization fencing. Mocked billing tests cover lifecycle and failure paths. Real Supabase concurrency, domain login, networked Stripe payment/webhook delivery and deployment smoke tests remain separate acceptance checks.

Account deletion is also guarded: billing must have ended and Checkout Sessions must be expired/resolved first. The endpoint does not cancel billing automatically, and a partial deletion keeps checkout fenced until an administrator finishes cleanup.

The anonymous meter is browser/host based: clearing cookies, changing browsers or visiting the other real domain while signed out can start another allowance. Account usage is shared once the same account signs in. There is no periodic reset of existing free reads.

See `docs/MEETING_RECAPS_ROLLOUT.md` and the guarded operational release script `supabase/rollout/meeting_recaps_enable.sql` for the later owner-approved rollout. Nothing in running this local preview authorizes pushing, deploying, migrating a remote database, or collecting payments.
