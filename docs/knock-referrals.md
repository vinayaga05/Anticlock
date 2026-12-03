# Knock referrals pilot

## Staging setup

1. Apply the API database migrations. Set `KNOCK_REFERRALS_ENABLED=true` in the staging API. Set `KNOCK_BOOKING_SETTLEMENTS_ENABLED=true` where authorized staff can record payments and refunds against verified receipts. Both flags default to off.
2. In Admin → Referrals, create a paused campaign. The proposed offer gives ₹50 to the referrer and ₹25 to the new customer, with 30 days to qualify and 90 days to use issued credit. Set the eligible service categories, minimum net payment, refund hold, per-referrer cap, dates, and total budget before unpausing. Accepted claims keep the terms that applied at signup.
3. Configure the web invite site and both store URLs. Use `REFERRALS_PUBLIC_WEB_ORIGIN=https://site.anticlock.online` with the current app link configuration. Set `APPLE_TEAM_ID`, `ANDROID_SHA256_CERT_FINGERPRINTS`, and `NEXT_PUBLIC_APP_STORE_URL` for the web deployment. Verify that the association endpoints match the identifiers and certificates of the signed test builds.

## Booking payment and refund policy

Service bookings currently use audited settlement records in Admin → Service bookings. Record payments, failures, refunds, and chargebacks using a unique external reference, the actual transaction time, a reason, and the amount if money moved. A booking status change and the legacy payment status field are insufficient to qualify a referral.

Both rewards enter Processing when the booking is completed and the verified cash payment meets the claim terms. A partial cash refund keeps the qualification if the net payment still meets the offer minimum. Cancellation, a refund below the minimum, or a chargeback can invalidate the qualifying booking. After issue, revocation removes unspent credit and records an audit entry for credits already honored.

At checkout, the quoted price and credits are reserved together for up to 24 hours or the credit expiry, whichever comes first. Record the confirmed discounted payment while the reservation is active. A booking fully covered by credits settles on confirmation. Rejected, cancelled, failed, or timed out reservations release the credits. A full cash reversal or booking cancellation restores applied credits to their original lots, subject to expiry and prior revocation.

## Release checks

1. On signed iOS and Android test builds, use an existing Account A to share through WhatsApp, Contacts, the native share sheet, and Copy link. Try without WhatsApp and cancel a share. For an installed app, open the HTTPS invite. For a fresh Play install, verify that the code reaches signup. For a fresh iOS install, reopen the original link or paste the code. Try the code on a second device.
2. Verify Account B's phone and finish signup. Check both accounts see Waiting for booking. Verify invalid codes allow ordinary signup, and verify existing accounts cannot claim a reward.
3. Complete B's eligible service booking, record the verified cash payment, and check both pending balances. After the refund hold, verify one notification per recipient and the two available balances. On B's next service booking, check the discount and final amount before confirmation, then settle the booking and check the redemption history.
4. Repeat with duplicate verification or payment requests, a cancelled booking, a partial refund, a full refund, a chargeback, concurrent checkouts, expired credit, an exhausted budget, and a campaign pause. Review the claim reason and credit ledger in Admin.
5. For the capped pilot, review verified signups, qualifying bookings, issued and redeemed credits, and refund rates in Admin. Use qualifying bookings to evaluate the campaign.
