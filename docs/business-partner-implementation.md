# Business Partner implementation checkpoint

13 December 2026. Local implementation; not deployed.

## Completed in this increment

- Separate SERVICE_PROVIDER / ECOMMERCE_SELLER contracts and persisted application/profile type.
- New partner choice with discovery explanation; existing service path remains available.
- Server-serialized resume-or-create by type and source; service drafts with selected categories resume their form.
- Application links resolve their saved type; capability negotiation prevents typed registration against an older backend.
- Seller draft editor with identity, category/contact preferences, confirmed map location, hours, working days, fulfilment, return policy, enquiry-only draft product names and import-later/skip choice.
- Revision-checked server saves, save-before-leaving, server stage restoration and conflict preservation.
- Additive repeatable migration; classify only service applications with service selections and no linked catalogue; leave ambiguous records unclassified.
- Database checks/triggers lock assigned type, match profile type to source application and reject cross-domain catalogue/service writes.
- Type gates in main Needs list/detail, booking access, Shop discovery/storefront visibility, merchant catalogue management, product creation/viewer access and quote merchant eligibility.
- Shop discovery no longer emits service offerings. Shared public business profile omits products for service providers and services for sellers.

## Remaining implementation before release

This is a draft-onboarding foundation, not completed seller onboarding. Seller submission is explicitly blocked and registration capabilities advertise `sellerSubmissionEnabled: false`.

1. Seller verification uploads, applicable legal/identity fields, policy consent, full product/variant/image/pricing editor and import processing.
2. Configured direct-owner plan/payment entitlements, receipts, submit readiness, seller admin review, approved profile projection and dashboard lifecycle. Existing payment integration currently handles other supported purposes; it must not be repurposed as a pretend successful seller registration.
3. Complete visibility audit for every search/index/assistant/recommendation/saved/media/web/QR/checkout path. Main query guards in this increment are not proof that every secondary consumer has migrated.
4. Remove remaining legacy product/service state and assistant product rows from Shop landing; add grouped shop product-match snippets and ranking/filter semantics.
5. Unify registered shops and external directory results under List/Map, with result selection, viewport searching, clustering and missing-pin behavior.
6. Production classification inventory, unresolved-business review, search-index rebuild, end-to-end database/API/native checks, then rollout. Do not apply the migration without the classification inventory: unclassified/mixed records will be intentionally absent from guarded discovery.

## Verification

- Contracts build, API typecheck and mobile TypeScript check passed during implementation.
- Focused native component checks cover partner routing, draft hydration, stage saving with revised version, failed-save preservation, seller/service editor boundary and existing service-category/settings behavior.
- `apps/api/src/provider/businessPartner.test.ts` checks draft validation and executes the actual SQL migration twice in disposable PGlite PostgreSQL, tests conservative classification, type immutability, source-application consistency and product/service database boundaries, then reruns the migration after new typed records exist.
- Local database-engine test invocation (replace module path with an installed PGlite distribution):

```sh
cd apps/api
PGLITE_MODULE_PATH=/path/to/pglite/dist/index.js node --import tsx --test src/provider/businessPartner.test.ts
```

No production data, payments, deployment or installed-device behavior was exercised for this increment. The full acceptance matrix remains in `business-partner-flow-spec.md`.
