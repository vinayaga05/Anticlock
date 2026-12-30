# Shop redesign on Android

## Full app navigation

Use the regular app entry point with its root navigator for this check. On the Android emulator, launch the debug app using the project's normal Metro server on port 8081 and open the Shop tab. The floating bottom tab bar should be visible. A standalone navigator containing only Shop cannot handle Saved, My Orders or Checkout.

1. Select Karur. The [full app](karur-full-app.png) showed 60 shops.
2. Open the bookmark, order bag and cart in turn. The Android test reached Saved, My Orders and Checkout. Back returned to Karur each time. No order was placed or changed.
3. Scroll to [Adyar Ananda Bhavan](karur-adyar-list.png), open [shop details](karur-adyar-details.png) and tap [Location](karur-adyar-location.png). The three merchant links and the map pin appeared. The app showed no unhandled navigation warnings during the full app check.

The Shop header tests check the route names dispatched by each button. The device check also verifies that the app registered those destinations.

## Isolated directory checks

The screenshots below came from the installed Android debug app with the Shop screen mounted in an isolated Metro session. The public production directory and category queries used read-only requests. The session used separate storage, empty registered seller results and empty locality suggestions. District selection used the app's existing picker.

| Check | Result |
| --- | --- |
| [Shop home](home.png) | The directory returned 7,523 shops. |
| [Categories](categories.png) | Searching for Stationery returned [113 results](stationery.png). |
| [Mobile shops](mobile.png) | The shortcut returned 222 listings. Android Back returned to Shop. |
| [Madurai](madurai.png) | The district returned 228 listings. Mobile phones narrowed the list to 7. Browsing all areas restored 222 mobile shops. |
| [Shop with phone](mobile-details.png) | A S Mobiles showed the call action, address, phone numbers, location pin, source attribution and unavailable catalog state. |
| [Product search](products.png) | Searching for “saree” under Online products returned four shops. |
| [Map](map.png) and [selected marker](marker.png) | The Madurai marker opened the Rajmahal Silks card. The card opened the same details as the list. |
| [Merchant price](price.png) and [location](location.png) | The listing displayed the merchant's ₹32,100 observation from 2026-12-30, opening hours, Tamil name, address, Google Maps link and shop pin. |

Original category illustrations fill gaps in directory photography. They do not establish inventory, branch availability or product appearance. OpenStreetMap listings retain attribution. Google Maps supplies the map and external search.

The focused Shop and related service directory suites passed 26 tests. Component tests covered seller photos, ratings, save, buy, enquiry, pending review, merchant links, contact and share actions. The mobile TypeScript check, focused ESLint, Android production-mode JavaScript bundle and repository whitespace check passed. No live seller login, order, call, share, deployment or Play upload was performed.
