# Publishing and measuring Meeting Recaps

Open **Meeting Recaps** in the dashboard and choose **New meeting recap**. Write and schedule the recap with the existing article editor. Select the **Meeting Recaps** section and any relevant towns or other sections. Enter the meeting town and date; the site creates the shared thumbnail automatically. Cross-posting keeps the same recap identity, so a signed-in reader can reopen its copy on the other publication without spending another free allowance.

The editorial preview shows the full text and the configured AI assistance disclaimer and corrections link. Public recaps keep the normal article advertisements. The preview omits advertisements so staff can review the text. Drafts and scheduled recaps can be previewed in the editor before publication.

Selecting Meeting Recaps applies recap access on every section in which that story appears. Regular published news stays free. Admin-only material remains private. Removing the Meeting Recaps section makes that story regular free news.

## Shared settings

A network administrator can change the monthly USD price, free unique recap allowance, corrections email, and standard disclaimer in the Meeting Recaps dashboard. A price change creates a matching Stripe price for new subscriptions; current subscribers keep the price to which they subscribed. The configured offer is saved only after the new Stripe price has been verified. The free allowance and editorial text apply immediately.

Pausing new subscriptions does not remove an existing subscriber’s paid access. The dashboard shows the intended Stripe mode and whether a matching key is configured; that status does not prove a successful checkout or verified webhook. A Stripe test checkout needs test-mode credentials. A live key alone cannot enable test payments. Real subscription completion must be verified separately before release; no actual Stripe checkout verification is claimed by this guide.

## Analytics

Choose **All time**, **Last 30 days**, or **Last 7 days**. Counts are aggregated from the complete database history rather than the first page of events. Network administrators see both publications; publication editors see their own publication.

The four main totals count distinct readers who used a free allowance, reached the paywall, clicked subscribe, or completed a confirmed subscription. Smaller totals show the underlying activity. A repeated visit to the same free recap does not create another free grant, and a repeated visit to the same locked recap does not create another encounter. Repeat subscribe clicks remain visible as activity.

A subscription conversion is recorded after verified Stripe payment. Renewals do not count as new subscriptions. Stripe test conversions, real paid conversions, and any earlier local checkout simulations are listed separately. An abandoned or unsuccessful checkout is not a completed subscription.

Signed-out readers are recognized by their browser cookie. Their activity joins their account when they sign in. Readers using multiple devices or clearing cookies may appear separately before signing in; these figures are useful funnel measurements rather than a count of uniquely identified people.

## Search and sharing

Recaps are marked as metered content in NewsArticle structured data, including recaps that the current reader can access for free. The full body is never embedded in JSON-LD. Public metadata includes the title and editorial excerpt, and the article body is excluded from search result snippets. Ordinary news retains its free-content metadata. Social links use a PNG version of the same town/date thumbnail, while the site uses the crisp SVG.

The paywall metadata follows [Google’s subscription and paywalled content guidance](https://developers.google.com/search/docs/appearance/structured-data/paywalled-content). Search engines can index the public introduction; they are not given a separate bypass to fetch subscriber bodies.
