# Knock Razorpay rollout

## What is wired

- Needs and Business Booking use the provider’s current in-person offering, price, hours, and availability. The slot is held for up to 15 minutes. A verified capture submits the booking to the provider and leaves it awaiting their acceptance. A zero-total booking skips Razorpay. Existing Knock Credits are reserved and recorded through the booking credit and settlement services.
- Shop uses the existing cart, tax, delivery fee, stock, and order attribution rules. Mark each eligible product **Physical delivery** on its admin product page. Unclassified and digital items are ineligible, including when included in a mixed cart. Approved product classification is stored separately from seller-editable listing data.
- Explore’s paid event page has no ticket checkout to extend. Its disabled state remains in effect. The separate event registration website uses a manual payment proof flow. Digital purchases and online sessions are outside this gateway rollout. Review delivery mode for any future product type against [Apple §3.1.3](https://developer.apple.com/app-store/review/guidelines/#payments) and [Google Play’s payments policy](https://support.google.com/googleplay/android-developer/answer/9858738).

## Set up Test Mode

1. Deploy the API, admin, and migration to a staging environment with its own PostgreSQL database. Build Knock with `react-native-razorpay` using the checked-in pnpm and CocoaPods locks. An over-the-air JavaScript update cannot add a native checkout SDK to an older app.
2. Set `KNOCK_RAZORPAY_MODE=test` and configure `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, and a separate `RAZORPAY_TEST_WEBHOOK_SECRET` in the API’s secrets. Enable automatic capture in Razorpay Test Mode and verify that a successful authorized payment reaches `captured`. Keep test and live mode on separate staging and production databases and dashboards.
3. Configure a public HTTPS webhook at `/webhooks/razorpay/test`. Subscribe to `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, and `refund.failed`. Use the webhook secret configured for that environment. Verify acknowledgment, duplicate handling, and the worker’s progress in the inbox. [Razorpay webhook setup](https://razorpay.com/docs/webhooks/validate-test)
4. Set `KNOCK_RAZORPAY_ENABLE_BOOKINGS=true`. Enable Shop with `KNOCK_RAZORPAY_ENABLE_SHOP=true` after classifying the staging fixtures. Paid in-person bookings and physical product purchases always require payment, including used products.
5. Use Test Mode to exercise payment, authorization without capture, dismissal, background/foreground, lost callback, retries while offline, closing the app before capture, and partial and full refunds. Check both merchant dashboard state and Knock’s booking, order, and Payments pages. Verify both native builds independently. Run a UPI app handoff only on supported physical devices with an approved environment and merchant configuration. Record whether the handoff was test or live.

## Production gate

### Business profile publication

The approved intended fee is ₹999 once per business application, before submission.
Admin → Payments stores this amount and the App Store and Google Play product IDs.
Publishing an in-app business profile is a digital feature and requires the applicable store billing integration.
The business submission gate and store purchase verification are pending that integration.
Changing the Admin amount also requires matching price configuration in both store consoles.
Keep the verified entitlement scoped to the business application so retries and resubmission do not charge twice.

- Confirm which entity is the merchant, whether it collects on behalf of independent sellers or providers, and the approved reconciliation, cancellation and refund policy. The captured amount belongs to the customer transaction. Provider settlement requires its own approved workflow. Automated payouts require a separate [Razorpay Route](https://razorpay.com/docs/payments/route) integration and Linked Accounts where applicable.
- Confirm Test Mode results and agree on the production rollout with the merchant owner. Set the distinct `RAZORPAY_LIVE_*` credentials, keep `KNOCK_RAZORPAY_MODE=live`, and register a separate webhook at `/webhooks/razorpay/live`. Set `KNOCK_RAZORPAY_LIVE_APPROVED=true` only after approval. Enable bookings first. Treat Shop activation and a real-money smoke test as separate production decisions.
- Reserve Razorpay Dashboard refunds for exceptions. In Admin → Payments, check the actual captured amount and remaining balance, provide a reason, and submit the refund. A pending refund keeps its amount reserved. For attributed Shop orders, Knock supports full refunds here. A partial refund needs item allocation for influencer commissions and should go through Finance.

## Monitor and roll back

- Admin → Payments shows attempts, captured references, refunds, failure counts, and reconciliation issues. Investigate unresolved reservations, approved captures with mismatched amount, duplicate or late captures, and refund failures. Recheck the checkout before taking action. If the original slot or stock is unavailable, use the recorded captured attempt to review and refund.
- Route structured `razorpay_processing_failure`, `razorpay_worker_failure`, and `razorpay_health` logs to the existing operational monitoring. Alert on sustained worker failures, growing pending or unprocessed counts, unresolved captures in refund review, or refund failures. Gateway responses, signatures, and raw webhook payloads are excluded from these logs.
- For rollback, turn the affected `ENABLE_*` flag off. New purchases report payment unavailable while existing verification, webhook processing, reconciliation, and refunds continue. Keep the migration, API, webhook endpoints, and secrets available. Review stale holds and refund cases before re-enabling.
- To rotate a webhook secret, coordinate the dashboard change with deployment and reconcile missed payments and refunds. Keep the test and live keys and secrets separate.

## Local verification

Use a disposable PostgreSQL database with a name containing `test`. Apply `pnpm --filter @anticlock/api db:migrate` with that database’s `DATABASE_URL`, build `@anticlock/contracts`, and run:

```sh
KNOCK_RAZORPAY_TEST_DATABASE_URL=postgres://.../knock_razorpay_test \
  pnpm --filter @anticlock/api exec tsx --test src/routes/razorpay.integration.test.ts
```

The integration suite exercises real PostgreSQL transactions with a mocked gateway. This validates ordering, deduplication, and recovery while keeping the test independent of merchant credentials and real money.
