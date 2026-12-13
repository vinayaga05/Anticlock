# Knock Shop rollout

## Release order

1. Deploy the API migrations and web storefront routes before releasing the updated mobile app. The migration runner applies `shop-discovery.sql`, `shop-quotes.sql`, and `shop-offers.sql`. It adds search indexes and tables for enquiries, branches, offers, redemption, and storefront activity.
2. Pilot in one town with approved, public shops, current stock, and verified storefront pins. Check at least one new product, one used product, and one Needs service. A listing without an explicit condition uses the existing listing source to distinguish seller-created used products from the operator catalog.
3. Test merchant replies, private photos, notification taps, and a supported delivery quote in Razorpay Test Mode. Linked in-stock physical delivery products use the Shop payment flow. Pickup and on-request quotes continue in Knock chat.
4. Publish ordinary offers tied to active products. Their product details and checkout use the published catalog price. Leave `KNOCK_SHOP_IN_STORE_OFFERS=false` while the pilot shops rehearse the counter workflow, then enable it after branch and code-entry checks pass.

`KNOCK_RAZORPAY_ENABLE_SHOP`, gateway credentials, and webhook verification govern paid orders. The Local Shop admin page uses the existing catalog and moderation permissions. Merchant tools use the roles on the existing business profile.

## Pilot checks

- Choose a locality manually, deny GPS, and return from an item to the same search and scroll position. Then allow location and verify nearby results. Search for a service and check its Needs destination.
- Open a store from its share link and scan the merchant QR. Check Android, iOS, and the signed-out web fallback. Confirm a pending or private store is hidden.
- Submit an enquiry to two shops, retry it, and send replies at different times. Confirm that each shop sees only its own reply. Check expiry, selection, and a blocked account.
- Review a linked quote at its agreed price, cancel a payment, retry, and confirm the order appears after recorded Razorpay capture. Verify gateway-disabled checkout stays unavailable.
- Check offer terms without GPS. At the counter, use a wrong branch, an inaccurate fix, an expired code, and a replayed code. Have two buyers attempt the final claim. The initial settings use a 150 m branch radius, a 100 m maximum reported accuracy, and a code lifetime of up to five minutes.

Use Manage Shop activity for storefront views, search-origin views, enquiries, replies, response time, paid orders, claims, and redemptions. Use the admin enquiry list to check the time of the first reply across selected merchants before expanding the pilot.
