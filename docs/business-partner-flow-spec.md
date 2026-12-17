# Become a Business Partner — product and engineering specification

Date: 13 December 2026. Status: proposed specification, ready for implementation planning. This document does not describe a completed implementation or production rollout.

## 1. Scope and product decisions

One user may own multiple businesses, including one service business and one shop. Each public business profile has exactly one type and one discovery domain:

| Business type | Discovery domain | Public content | Customer destination |
| --- | --- | --- | --- |
| `SERVICE_PROVIDER` | `NEEDS` | Service offerings, availability and service enquiries/bookings | Service-provider profile |
| `ECOMMERCE_SELLER` | `SHOPS` | Shop profile, offers and physical-product catalogue | Shop profile, then catalogue |

Keep `providerKind = business` as the existing legal/profile classification. Introduce a separate `businessType`; do not reuse provider kind for discovery ownership. A mixed business needs two independently approved profiles, with explicit links between them if desired. Never automatically enroll it in both domains.

In Shops, every landing/search result is a business. Searching “iPhone 15” returns shops with matching approved products. The shop appears once; product names and availability appear as small match chips. Selecting the result opens the shop with that query applied to its catalogue. Product selection and purchase happen there.

Use TringoBiz as discovery inspiration only. Retain Knock typography, colors, navigation and reusable components. Keep cards concise, with secondary information and actions in the profile. Use one List/Map switch for the same filtered shop result set, including registered shops. The imported directory must not have an independent map mode that omits Knock shops.

Existing imported TringoBiz directory entries are external listings, not verified Knock sellers. Preserve source attribution and open an internal directory detail with clearly identified source/contact availability. Offer source navigation as a secondary action. They cannot receive orders, accept payments, publish products or receive a Knock verification badge until an authorized owner claims and completes seller onboarding. Do not fabricate catalogues or product matches for these records.

### Current implementation evidence and gaps

Source reviewed in the current checkout:

| Existing capability | Relevant source | Required change |
| --- | --- | --- |
| Settings provider entry and immediate draft creation | `BecomeProviderCard.tsx`, `ProviderApplicationStartScreen.tsx` | Insert selection/resume routing before draft creation |
| Server applications, dynamic service forms, uploads, review | `apps/api/src/provider/ProviderApplicationService.ts`, `routes/provider.ts` | Add explicit type and seller stages; preserve service flow |
| Shared provider/application tables | `apps/api/src/db/schema.ts` | Add business type, integrity rules and seller extension tables |
| Shop approval/block/privacy visibility | `apps/api/src/shop/shopDiscoveryVisibility.ts` | Add seller-only type gate; align Needs and every public entry point |
| Shop-name and product matching | `ShopDiscoveryService.ts` | Add shop-only contract, product snippets, complete filter/ranking semantics |
| Shop screen retains legacy product/service states and product-oriented assistant rows | `ShopScreen.tsx` | Remove all routes/state transitions that expose product/service discovery, including assistant navigation |
| Map currently belongs to imported directory component | `ShopDirectory.tsx` | Unified registered/external business result model and List/Map state |
| Publication amount/verification fields and some publication payment logic | `paymentSchema.ts`, `PaymentService.ts`, `provider/businessPublication.ts` | Complete direct-owner plan/payment/entitlement flow; do not assume existing influencer payment path covers it |

These findings concern local source. Server deployment completion and native map operation are not established by this specification.

## 2. Entry and screen-by-screen journey

### Shared entry and resume

Replace the settings action label with “Become a Business Partner”; existing “Become a Service Provider” entry links also open the new choice screen. Existing application-specific deep links resume that application's stored type directly.

Screen title: **Grow your business with us**. Subtitle: **Choose how you want customers to discover you.**

| Selection card | Supporting copy | Destination |
| --- | --- | --- |
| Become a Service Provider | For professionals offering services. Plumbers, electricians, tutors, beauty professionals and repair technicians. Customers find you in Needs. | Existing service onboarding |
| Open a Shop / Become an E-commerce Seller | For merchants selling physical products. Grocery, mobiles, clothing, electronics and bakeries. Customers find you in Shops. | Seller onboarding |

Select a card, show its selected state and discovery explanation, then enable Continue. Announce selection to screen readers. Before creating anything, fetch owned draft/review applications by type. Show “Continue application · {business name/reference}” and last saved stage; return a matching open draft atomically on repeated Continue requests. If several distinct businesses exist, show a chooser. “Register another business” is a separate explicit action, not a retry side effect.

Server owns progress and application ID. Save after field groups and stage completion; show Saving / Saved / Save failed. Save and exit remains available. Restore across devices. Local encrypted draft edits may buffer during disconnection; submission requires server synchronization. On edit conflicts show a reload/compare choice using revision numbers, never overwrite silently.

Before catalogue/services exist, changing type requires a confirmation: “This changes where customers find this business. Your basic contact details will be kept. Type-specific details will be archived.” The server returns a preview of affected fields. After offerings, products, a payment quote or a submission exist, lock in-place type changes. Offer a separate application with shared basics copied and explicit confirmation; keep the original, its orders and payment history. Do not transfer approval, paid entitlement or content automatically.

### Service provider path

| Screen | Inputs/behavior | Exit requirement |
| --- | --- | --- |
| Services | Existing category/subcategory and service-specific workflow | At least one published service category |
| Business details | Existing name/contact, profile and service-dependent questions | Existing field validation |
| Coverage and availability | Home visit, provider location or online; areas, radius, slots/hours | Existing mode-dependent location rules |
| Professional details | Experience, pricing approach, photos, qualifications/documents where required | Required professional fields complete |
| Review | Summary, missing-field links, Needs discovery explanation | Readiness response has no blockers |
| Plan and payment | Applicable plan, itemized quote, secure checkout and receipt | Verified entitlement or explicitly configured free/waived plan |
| Submit | Confirm declarations; immutable submitted revision | Server validates readiness and payment atomically |
| Application status | Reference, timeline, receipt, review feedback and next step | Approval publishes exclusively in Needs |

Preserve current optional legal registration fields and service-specific qualifications. Do not introduce mandatory GST/PAN/registration for all service providers as a side effect of this split. Physical venues require a confirmed entrance pin; eligible home-only/online modes retain existing location behavior.

### Seller path

Progress: Identity → Location & fulfilment → Verification → Catalogue → Review → Plan & payment → Submit. Every editable stage supports Save and exit.

| Screen | Fields | Validation and presentation |
| --- | --- | --- |
| Shop identity | Shop name; owner/contact person; verified mobile; email; logo; cover; short description; shop category/subcategory; optional applicable GSTIN/registration and PAN/tax identity; chat/phone/WhatsApp preferences | Distinguish public shop information from private legal identity. Explain optional legal fields. Validate supplied identifiers server-side; only expose consented contact channels. Missing optional imagery uses a neutral placeholder. |
| Location | Street address; unit/floor/landmark; city/locality/postal code; confirmed latitude/longitude; timezone; weekly hours and closures | Search, manual pin and user-initiated GPS. Permission denial leaves manual entry. Default map center never counts as confirmation. Support split hours, overnight hours and dated closures. |
| Fulfilment | Pickup, local delivery and/or shipping; delivery zones/radius; fee; minimum order; estimated time; return/exchange policy | At least one supported method. Require radius/zone and fee policy for local delivery; serviceable postal zones and shipping policy for shipping. Store money in minor units. Checkout revalidates eligibility. |
| Verification | Configured owner ID, address proof, shop-front photo; business/GST proof when applicable; provider-managed payout onboarding if platform settlements are used | Private uploads, scan/validation status, expiry where relevant. Do not expose bank or ID data in public profiles/search. Prefer payment-provider tokens for payout details. Required evidence comes from versioned policy by business/category. |
| Policy consent | Terms, privacy, applicable fees/commission, catalogue standards and prohibited-items policy | Explicit consent to versioned documents with timestamp and actor; accessible document links and clear fee copy. |
| Catalogue setup | Add a product / Import later / Skip for now | Saving products creates draft catalogue content tied to application. Empty catalogue does not block shop application approval; empty shops match name/category only and never show a Buy action. |
| Review | Business type, completion, catalogue mode/count, required documents and status, contact visibility, fulfilment, policies | Missing-field links return to the right stage. Preview is owner/admin-only. Review data uses server-calculated readiness. |
| Plan and payment | Plan; amount, tax, renewal schedule, commission terms, cancellation/refund terms | Show exact server quote/version; no invented launch prices. Confirm changed price/terms before starting a new checkout. |
| Submit and status | Confirmation, application reference, receipt link and next-step timeline | Submission follows verified payment. Reopening returns to the same application and relevant state. |

The existing backend-configured publication fee is the starting integration point, not approval for new plan prices, tax rates, renewal periods or commission values. Preserve configured values; new commercial options require explicit configuration before release. Confirm the appropriate platform payment integration before enabling paid onboarding on each distribution channel. An unavailable paid plan cannot silently become free.

### Product editor and dashboard

Each product has title, product category/subcategory, optional brand, short/full description, images, currency, base/sale price, SKU, typed attributes, variants, stock quantity/state, supported fulfilment methods, and visibility `DRAFT | ACTIVE | HIDDEN`. Include `purchaseMode = BUY | ENQUIRY_ONLY`; enquiry-only products may omit price and show “Ask shop for price”.

Variants carry SKU, attributes (size/color/weight/storage etc.), optional price override and independent inventory. Product availability derives from sellable variants and inventory policy. “Low stock” follows a seller-configurable threshold. No invented inventory count when a seller provides only availability. Validate sale price ≤ regular price, image ownership, valid currency, unique seller SKU, compatible attributes and at least one fulfilment option for purchasable items.

Import-later leads to dashboard import setup; skip records that decision. Imports need preview, column mapping, per-row errors, batch idempotency and draft-only creation. Approval of an application does not approve imported products automatically.

After approval, Shop Dashboard contains overview/completion, profile/hours/contact, catalogue and stock, imports, offers, enquiries, orders, fulfilment, payout connection if applicable, plan/receipts, verification and review feedback. Roles: owner, manager and analyst; enforce capabilities server-side. Managers cannot change ownership, payout destination or billing privileges without explicit permission. Service dashboards cannot publish a shop catalogue.

## 3. End-to-end flow

```mermaid
flowchart TD
  A[Become a Business Partner or legacy provider entry] --> B[Choose business type]
  B --> R{Existing application for this business?}
  R -->|Yes| RS[Resume stored type, revision and stage]
  R -->|No| T{Selected type}
  RS --> T
  T -->|Service Provider| C[Existing service category and professional onboarding]
  C --> C1[Details, coverage, availability and required documents]
  T -->|Shop Owner| D[Shop identity]
  D --> D1[Location, confirmed map pin, hours and fulfilment]
  D1 --> D2[Verification and policy consent]
  D2 --> D3[Catalogue: add now, import later or skip]
  C1 --> E[Review server readiness]
  D3 --> E
  E --> P[Select applicable plan and confirm quote]
  P --> P1[Start or resume payment attempt]
  P1 --> P2{Server-verified result}
  P2 -->|Failed or cancelled| P1
  P2 -->|Pending| P3[Reconcile webhook or payment status]
  P3 --> P2
  P2 -->|Paid or configured waiver| S[Submit immutable application revision]
  S --> U[Submitted then under review]
  U --> V{Admin decision}
  V -->|Changes requested| W[Edit flagged sections and resubmit]
  W --> E
  V -->|Rejected| X[Private status and review reason]
  V -->|Approved| Y{Stored business type}
  Y -->|Service Provider| N[Needs eligibility and provider profile]
  Y -->|Shop Owner| Q[Shop eligibility and shop profile]
  Q --> Q1[Approved active catalogue contributes search signals]
  N --> Z[Notify applicant with reference and destination]
  Q1 --> Z
  NS[Needs: search service and location] --> NG[Type and public eligibility gate]
  NG --> N
  SS[Shops: search business or product and location] --> SG[Seller and public eligibility gate]
  SG --> G[Match approved products and shop fields]
  G --> H[Group once per shop and rank]
  H --> L[List or map using the same filters]
  L --> Q
  Q --> CAT[Browse catalogue within selected shop]
  CAT --> BUY[Enquiry or existing verified purchase checkout]
  Y --> SUSP[Suspend, expire or revoke publication when required]
  SUSP --> HIDE[Remove public visibility and search eligibility]
```

Every node with editable inputs saves progress. A matching valid paid entitlement survives requested changes; only a new fee-bearing plan/policy change creates a newly disclosed quote.

## 4. Customer screens and list/map discovery

Needs retains task/service search, service categories, location matching, provider availability, service details and enquiry/booking actions. Queries, recommendations, category counts and deep links return eligible `SERVICE_PROVIDER` businesses only.

Shops landing uses “Search shops or products”, location, compact shop categories and Nearby/Recommended/Verified shop sections. Render one concise card per shop. Offer cards may link into a shop, but must not recreate a direct product purchase feed. Keep saved businesses, orders and cart accessible without dominating discovery.

Default shop card: image/placeholder, name, category, area/distance, open status when known, genuine review summary and applicable delivery/pickup indicator. Show verified only for the verification scope actually passed; contact verification is distinct from business verification. Product-led searches add at most three text chips such as “Matches: iPhone 15 · In stock”. Primary action is View Shop. Put Call/WhatsApp/Enquiry in compact accessible secondary actions or the profile to avoid crowded cards. Missing hours means “Hours unavailable”; zero reviews does not become a fabricated rating.

List/Map shares query, city/area/GPS origin, category, open-now, verified, minimum rating, fulfilment and radius. Default proposed radius: 25 km, configurable. Distance needs a confirmed user search origin; selecting a city uses its clearly labeled center, not “your location”. Without coordinates show locality and allow list browsing. Ask for GPS permission only after Use current location.

Map shows confirmed public shop pins and clusters at wider zooms. Tapping a pin selects a compact business card with View Shop. List selection and map selection share the shop ID. Preserve filters, selection, scroll and camera when switching. Moving the map shows “Search this area”; search only on that action. A viewport search uses bounds as its geographic constraint and explicitly replaces the prior radius/area constraint; show the new area label. Returning to the chosen city restores its search state. Fit results on query/location changes, not every render. List results without pins remain accessible with a count explaining map omissions. Map loading failure offers Retry and List with filters intact.

Price is an optional product-led filter: “Shops with matching products under ₹X”. It applies to matching, approved, priced products in a shop; it does not claim that all products are under that amount. Hide it for pure business browsing. Nearby surroundings use locality/category/radius and map bounds; avoid ambiguous “surroundings” scoring. Do not ask the user to define more filters to deliver the basic map/list experience.

Shop profile includes cover/logo/name/category, verified scope, about, address/map/hours, allowed contact methods, reviews, current offers, grouped catalogue, within-shop product search, stock/price, pickup/delivery/shipping/returns, report actions and eligible related nearby shops. From product search, show “Matching ‘{query}’” with Clear to browse all. Deep links recheck current domain and publication status. Unavailable shops show a consistent unavailable screen without exposing hidden catalogue details.

## 5. API contracts

All routes below are recommendations; existing routes remain until compatible clients migrate. Keep contracts in `packages/contracts`. Use shared error envelope `{ error: { code, message, details? } }`, UUID resource identifiers, ISO timestamps, currency codes and integer minor-unit money.

| Method and route | Purpose and key contract |
| --- | --- |
| `GET /v1/business-applications?businessType=&status=` | Owned application summaries, stored type, revision, saved stage and allowed actions |
| `POST /v1/business-applications` | `{ businessType, intent: RESUME_OR_CREATE, businessIntentId }`; `Idempotency-Key`; returns existing open application for that intent or creates once |
| `GET /v1/business-applications/:id` | Owner/authorized member/admin; private payload and progress |
| `PATCH /v1/business-applications/:id` | Stage data plus expected revision; `409 revision_conflict` on stale edit |
| `POST /:id/type-change-preview`, `POST /:id/change-type` | Affected-data preview token; confirmed change with revision; `409 business_type_locked` after content/payment/submission |
| `POST /:id/document-upload-sessions` | Authorized private uploads; completion scans and associates evidence with application |
| `PUT /:id/catalogue-draft`, `POST /:id/catalogue-imports` | Seller-only draft products/import job; same catalogue validation as dashboard |
| `GET /:id/readiness` | Stage completion, field blockers, document results, consent versions, catalogue count and payment requirement |
| `GET /v1/business-plans?businessType=&channel=` | Available configured plans and disclosures for client distribution channel |
| `POST /:id/payment-quotes` | Plan/version and readiness revision → authoritative price/taxes/terms snapshot and expiry |
| `POST /:id/payment-attempts` | Quote ID, idempotency key → existing pending attempt or payment-provider checkout data |
| `GET /:id/payment-status` | Server payment/entitlement state, permitted retry, receipt; resume pending payment |
| `POST /:id/submit` | Expected application revision and quote/entitlement reference; atomic validation and submission; repeated calls return same submission |
| `POST /v1/admin/business-applications/:id/reviews` | Role-gated approve/request changes/reject with revision, reason and per-field feedback |
| `POST /v1/admin/businesses/:id/lifecycle-actions` | Suspend/reinstate/unpublish with reason, expected revision and audit |
| `GET /v1/needs/providers` | Service-provider-only results, cursor and service filters |
| `GET /v1/shops` | Shop-only results; query/category/location/bounds/radius/open/rating/fulfilment/verified/price, cursor, result-set token |
| `GET /v1/shops/map` | Same eligibility/filter contract, bounded viewport, clusters/pins and exact/truncated counts; no silent first-20 cap |
| `GET /v1/shops/:shopId` | Public seller profile after current visibility checks |
| `GET /v1/shops/:shopId/products` | Within-shop catalogue, query/category/stock filters and product cursor |
| `POST/PATCH /v1/merchant/shops/:shopId/products[/:productId]` | Member permission plus seller type and lifecycle checks; revisions for conflicting stock/content edits |

Relative `/:id/...` application routes above use `/v1/business-applications` as prefix. Reuse existing payment webhook, reconciliation, receipts and purchase endpoints where their supported purpose and authorization match; extend purpose handling explicitly for business onboarding.

Example shop-search result:

```json
{
  "shops": [{
    "id": "8e1c4f1b-358b-41f4-b7c8-aa9d1c668552",
    "businessType": "ECOMMERCE_SELLER",
    "name": "Sound World",
    "category": { "id": "electronics", "name": "Electronics" },
    "distanceKm": 1.2,
    "location": { "area": "Adyar", "city": "Chennai", "latitude": 13.0012, "longitude": 80.2565 },
    "openingStatus": "OPEN",
    "rating": { "average": 4.4, "count": 18 },
    "verification": { "businessVerified": true, "contactVerified": true },
    "fulfilment": ["PICKUP", "LOCAL_DELIVERY"],
    "matchedProducts": [{ "id": "ff98589c-97b9-4dca-8898-68736bd57ac4", "title": "Sony wireless headphones", "stockState": "IN_STOCK" }],
    "matchCount": 2,
    "catalogueQuery": "wireless headphones"
  }],
  "nextCursor": null,
  "resultSetToken": "opaque-search-snapshot-token"
}
```

`matchedProducts` are explanatory snippets; the response has no top-level purchasable product array. Card actions route to the shop. Keep legacy mixed `/v1/shop/discovery` responses compatible for storefront consumers, but change landing consumers and assistant results to shop-only contracts. Legacy routes still enforce type boundaries. Do not globally remove within-shop catalogue support to simplify landing search.

Validation errors include `business_type_mismatch`, `business_type_locked`, `revision_conflict`, `payment_required`, `payment_pending`, `quote_expired`, `verification_incomplete`, `consent_outdated`, `application_not_editable`, and `shop_unavailable`. Return public-safe not-found responses for inaccessible profiles/resources.

## 6. Data model and integrity

| Entity | Essential fields and relationships |
| --- | --- |
| User | Existing mobile user; owns applications/business memberships |
| BusinessApplication | Owner, business intent, immutable type after lock, revision, stage, application status, private payload, schema/policy versions, submitted snapshot and public business FK |
| BusinessProfile | Existing providers row extended with explicit `businessType`, lifecycle and source application; discovery domain generated from type |
| ServiceProviderProfile | One-to-one business extension; service-only coverage/availability/offerings |
| ShopProfile | One-to-one seller extension; category, approved public revision, public contacts, location/timezone, hours/closures, policies |
| ShopCategory | Independent shop taxonomy with parent/status; optional product-to-shop category mappings, never service-tree IDs reused as seller identity |
| Product | Required ShopProfile FK, optional originating application FK for drafts, category/brand/title/attributes, purchase mode, price/currency, content revision, moderation and visibility |
| ProductVariant | Product FK, attribute combination, SKU and price override; unique attribute combination per product |
| Inventory | Variant or unvarianted product stock, reserved quantity, threshold, revision and stock policy; transactional reserve/release |
| FulfilmentOption | Shop FK, mode, zones/radius/postcodes, charges, minimum, estimate and product overrides |
| VerificationDocument | Application/business FK, private media, kind, verification state, expiry, reviewer and retention metadata |
| SubscriptionPlan / Entitlement | Versioned configuration by type/channel; purchase period, approved waiver, renewal/expiry and payment reference |
| Payment / PaymentAttempt | Application/quote/purpose, provider identifiers, amount/currency, state, immutable quote, reconciliation and receipt |
| ApplicationReview / AuditEvent | Submitted revision, actor, action, reason, per-field feedback, before/after revision and timestamps |
| SearchIndexRecord | One per eligible shop plus child product documents; business type, domain, publication generation, approved revisions and geo data |
| Offer | Shop FK, terms, review/visibility, expiry and stock rules; only eligible shops surface publicly |
| Rating/Review | Business FK, author, moderation, rating, verification provenance where supported; published aggregates only |

Enforce valid `businessType` with a database enum/check. Derive domain with a generated column or equivalent database constraint: never let clients independently set it. A composite unique key `(business_id, business_type)` and composite FK/check constraints on service/shop extensions enforce the type boundary. Shop products reference the seller extension, never an arbitrary provider ID. Application-to-profile type must match via composite FK. Approval transition and public-profile projection occur in one database transaction.

Draft catalogue belongs to the private application until approval. It may use an unlisted shop shell, but public profile projection is absent until approval. A partial unique index on owner + stable businessIntentId for open applications prevents duplicate drafts under concurrency; users create separate business intents explicitly. Do not impose one application per user globally. Unique payment-provider transaction ID and purpose/application/quote idempotency prevent duplicate entitlements.

Maintain database publication eligibility as the authoritative gate. Search documents, caches and public APIs may never override it. Seller type/authorization checks apply to catalogue mutations, saved items, offers, recommendations, enquiry routing, quote recipient selection, web/QR profiles, assistant/tool search and deep links as well as primary lists.

## 7. State machines and visibility

Keep application review, payment, business lifecycle and catalogue states separate. The status screen composes them; this avoids equating paid with approved.

| Machine | States and transitions |
| --- | --- |
| Application | `DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED / CHANGES_REQUESTED / REJECTED`; `CHANGES_REQUESTED → SUBMITTED` after readiness; reopening a rejection needs an explicit permitted action and new review revision |
| Payment attempt | `CREATING → PENDING → SUCCEEDED / FAILED / CANCELLED / EXPIRED`; late provider confirmation can reconcile an apparently expired/pending attempt to succeeded; refunds tracked separately, never by overwriting successful history |
| Entitlement | `PENDING → ACTIVE → EXPIRED / REVOKED`; renewal creates a new period; configured free/waived entitlement has auditable provenance |
| Public business lifecycle | `UNPUBLISHED → ACTIVE → SUSPENDED / EXPIRED / ARCHIVED`; reinstatement requires current approval, documents and entitlement |
| Product visibility | `DRAFT → ACTIVE ↔ HIDDEN`; moderation separately `PENDING / APPROVED / CHANGES_REQUESTED / REJECTED`; inventory availability separately in/low/out-of-stock |

Customer visibility = correct domain/type AND active owner AND approved application/revision AND active public business AND required entitlement valid AND applicable verification valid AND no viewer block/privacy exclusion. A product additionally needs approved content, ACTIVE visibility and eligible parent shop. Out-of-stock products can remain visible within catalogue with accurate status; availability filters exclude them when requested. They never permit purchase unless inventory policy explicitly supports a separately designed backorder flow.

Status labels: Draft, Payment pending, Submitted, Under review, Changes requested, Approved, Rejected, Suspended and Expired / renewal required. Payment pending is displayed from payment state while the application stays draft. After capture and before submit, show “Payment confirmed — submit your application”. Approval never follows a client checkout callback alone.

Payment success locks an entitlement to the quoted business/type/plan and creates one receipt. Pending: show Check status, reconcile server-side and discourage another attempt. Failure/cancel: preserve application and allow retry only when the prior attempt is terminal. Webhook signatures, exact amount/currency/purpose, duplicate delivery and provider-order identity are verified. Reconcile missed callbacks/webhooks. If duplicate captures occur despite protection, create one entitlement and route surplus payment to an auditable refund/review workflow. Receipt/invoice comes from verified payment and configured issuer/tax data; draft checkout is not proof of payment.

Sensitive approved-profile edits create a pending revision; serve the prior approved revision until review. Safety-related suspension removes visibility immediately. Draft-only catalogue changes do not publish by association. Document-expiry reminders use configured lead times; expiry follows documented policy, with a status explanation and resubmission path. Existing orders remain available privately for fulfilment/support during suspension or expiry.

## 8. Search indexing, ranking and filtering

1. Apply type/domain/publication/privacy eligibility before matching, counting, ranking or producing snippets.
2. Normalize query language/case; support literal multi-token prefixes and category synonyms. Search shop name/category plus approved product title/category/brand/tags. Do not ingest private documents, hidden products, service offerings or unreviewed edits.
3. Product matches must belong to an eligible seller shop. Group by shop ID before pagination; retain up to three relevant distinct snippets and exact match count. Variants do not duplicate a shop or snippet title unnecessarily.
4. Rank relevance first: exact shop/title match, token phrase match, category/brand match, then partial/synonym matches. Within relevance bands use proximity, relevant stock availability, legitimate review quality and verified scope. Proposed weights/tie-break policy must be tested and configurable; verification cannot make an irrelevant shop outrank a relevant exact match. Stable shop ID breaks ties.
5. Apply location/category/open/rating/fulfilment/verified filters consistently to lists, map clusters and counts. Evaluate hours in shop timezone, including overnight closures. Unknown opening status fails open-now filter rather than claiming open.
6. For product-led budget filtering require a matching product with a known price within budget. Enquiry-only/unknown-price matches remain eligible without a price filter. Reflect the filter in snippets.
7. Use opaque cursors bound to normalized query/filter hash and index generation. Result-set token pins ranking across pages; expire it clearly. No shop duplication or skipped shop due to paginating products first.
8. Publish index updates from a transactional outbox after approval, moderation, stock, hours, suspension or expiry. Use monotonic publication generations to discard stale/out-of-order events. Recheck database eligibility when hydrating search/map results so a delayed delete cannot expose a suspended shop. Use reconciliation jobs for drift and hard-expiry checks on reads.

## 9. Acceptance criteria and edge cases

| ID | Measurable outcome |
| --- | --- |
| AC01 | Both existing provider entry and new partner entry show the two cards; service choice resumes original service stages with saved values intact. |
| AC02 | Repeated taps, retries, concurrent devices and app restarts produce one open draft per business intent, with persisted type and stage. |
| AC03 | Service providers never appear in Shops lists/maps/counts/related results/quotes or shop deep links, even with product-like names or legacy products. |
| AC04 | Sellers never appear in Needs search/categories/matches/provider deep links, even if their description contains service words. |
| AC05 | Shops landing, product queries, assistant-driven navigation and empty states show business results only. One shop with ten matching products renders once, with at most three snippets. |
| AC06 | Opening a product-led shop result shows its matching catalogue; purchase begins only within the shop. Hidden/pending products cannot generate snippets. |
| AC07 | Map and list use the same eligible result/filter contract, cover registered shops, preserve state and disclose unmapped/truncated results. GPS denial and map failure retain a usable list. |
| AC08 | Seller application supports all stages, skip/import-later catalogue, private preview, review feedback, resume and post-approval dashboard. |
| AC09 | Unapproved content remains private through public APIs, media access, search caches and deep links. Only approved active content is public. |
| AC10 | Paid submission requires server-verified entitlement; pending/failed/cancelled/duplicate/late payments cannot produce duplicate approval, charge intent or receipt. |
| AC11 | Type mismatch mutations fail on API and database constraints; unauthorized users/managers cannot edit catalogue, evidence, payouts, billing or reviews. |
| AC12 | Required readiness blockers are field-addressable; optional legal fields remain optional under the existing service policy. Default/unconfirmed venue pin fails validation. |
| AC13 | Sensitive edits and document expiry follow review/lifecycle policy; suspension hides public results despite stale index/cache state. |
| AC14 | Backfill is reconciled before activation; ambiguous legacy businesses remain gated for classification and retain their private history. |

Additional edges: deleted categories need remapping without lost draft fields; deleted/failed media must not block unrelated edits; changed plan quote/consent version needs explicit re-review; offline stock can become unavailable at checkout; contacts withdrawn by seller disappear from actions/caches; phone/WhatsApp unavailable falls back to another enabled channel; removed or blocked shop opens an unavailable screen; address changes invalidate an old confirmed pin; conflicting catalogue imports cannot overwrite newer dashboard edits. Empty catalogue approval is allowed with clear “Catalogue coming soon” and enquiry actions if enabled. Rejection does not imply an automatic refund; show the quoted configured policy and recorded refund state.

## 10. QA plan and migration

### QA scenarios

| Surface | Test and expected result |
| --- | --- |
| iOS and Android onboarding | Both selections; back/exit/kill/relaunch; concurrent draft creation; cross-device resume; existing application deep link; type-lock confirmation |
| Service regression | Existing categories, dynamic questions, optional legal fields, required qualifications, home/online/venue modes, saved legacy drafts, submit/review/approve |
| Seller onboarding | Required/optional identity, supplied invalid identifiers, verified contacts, all fulfilment combinations, split/overnight hours, denied GPS, manual pin, uploads/expiry, skip/import/error cases |
| Payments on each supported client | Success, failure, cancel, pending, callback loss, app termination after capture, expired quote, amount mismatch, duplicate webhook, webhook before callback, late success and retry race; one entitlement and receipt |
| Admin web | Filter by type, submitted snapshot/field feedback, unauthorized reviewer, stale-review conflict, approve/request changes/reject/suspend/reinstate, audit and private document permissions |
| Discovery API/index | Service named “iPhone repair” excluded from Shops; shop named “Tutor Books” excluded from Needs; product title/brand/tag matches return one shop; hidden content and stale index cannot leak |
| Shop mobile/web | Business cards only; match snippets; catalogue query carryover; saved/related/QR/deep-link restrictions; stock changes between selection and checkout |
| List/map on native clients | Same filters and IDs, clusters/bounds, Search this area, unmapped entries, stale camera updates, multiple pages, zero results, tile failure, denied/approximate GPS, change city and restore list |
| Web equivalents where exposed | Browser history, refresh/resume, responsive cards, keyboard/screen-reader forms, public SEO/sitemap type gating and no private review preview indexing |
| Accessibility and resilience | Largest supported text, VoiceOver/TalkBack, iPhone/iPad and small/large Android layouts, focus/validation announcements, dark mode, poor connectivity and retriable uploads |
| Migration fixtures | Service-only, seller-only, ambiguous/mixed, missing source application, inactive owner, pending/rejected, approved with old payment exemption, referral/influencer draft, external directory-only record |

Use integration fixtures to verify database constraints, authorization, publication and payment races; UI tests verify navigation/resume and result kinds. Run native map/contact/payment handoffs on actual supported builds. Mocked rendering and compilation alone do not establish live map or payment acceptance.

### Migration and rollout

1. Inventory applications/providers/products/offerings, review states, current payment exemptions and source links. Produce a dry-run classification report with counts and ambiguous IDs. Preserve database backup and rollback images; no destructive catalogue cleanup.
2. Add nullable business type, extension tables, constraints initially unenforced for legacy rows, revision/intent IDs and type-aware contracts. Keep existing `providerKind` intact. Deploy compatible server reads/writes behind feature flags before new clients.
3. Classify established service-only profiles as SERVICE_PROVIDER. Classify sellers only with reliable existing seller enrollment/catalogue ownership evidence. Product presence alone is insufficient for mixed records. Resolve ambiguous/mixed profiles through owner/admin review; keep them out of the new discovery index until resolved, with private dashboard access and history preserved. Show affected owners a clear classification task.
4. Preserve original application IDs, data, service selections, review history, ownership/referral records and payment history. Migrate legacy Individual/Business kind independently of business type. Explicitly record any grandfathered entitlement from existing publication rules; do not silently levy new fees or remove an established exemption.
5. Backfill seller extensions and product FKs only for confirmed sellers. Retain legacy products of service profiles privately pending classification/separate seller enrollment; do not publish them or delete them. External imported listings remain in their separate attributed directory model until ownership onboarding.
6. Update create/update/submit/approve, catalogue mutation, Needs and Shop visibility, recommendation/assistant/quote/saved/offer/web/QR routes. Old clients use compatible endpoints with server type gates; they cannot bypass new separation. Existing application links infer type from server data; new applications from legacy service-only endpoints default explicitly to SERVICE_PROVIDER.
7. Build a fresh versioned search index with seller-only shop parents and approved product children. Shadow compare query results/counts with database eligibility, test map/list parity and remove all ambiguous/service contamination before alias switch. Keep DB eligibility hydration checks during rollout.
8. Release new partner entry and seller screens on iOS/Android and applicable web/admin surfaces. Remove legacy product/service landing branches and product-based assistant rows, rather than merely hiding tabs. Roll out unified map/list using current map integration, with live SDK validation.
9. Turn on constraints/non-null types after reconciliation; enable onboarding/payment only for configured supported plans/channels. Canary with test businesses across both types. Observe draft-resume failures, payment reconciliation, zero-result queries, missing map pins and domain-violation counters. Any domain violation blocks rollout progression.
10. Roll back feature flags/client entry/index alias if necessary. Preserve compatible schema and captured payments; never revert paid records or reviewed applications with a destructive database restore. Reconcile any events created during rollback before re-enabling.

### Implementation sequence and release gate

Deliver in dependent slices: (1) explicit type/schema and legacy classification, (2) shared public/API authorization gates, (3) partner choice/resume and seller stages, (4) plan/payment/submission/review, (5) shop-only search and snippets with unified map/list, (6) dashboard/import and moderation completion, (7) migration/canary/native acceptance. Existing catalogue/order/payment integrations should be extended where suitable rather than duplicated.

Release requires AC01–AC14 demonstrated, migration counts reconciled, no cross-domain results on any supported client/API, and recorded live native map/payment acceptance. This specification leaves commercial values configurable; it does not establish new fees, subscription periods, commissions or required tax documents.
