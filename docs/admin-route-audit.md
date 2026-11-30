# Anticlock Admin route audit

The live site opened in an existing authenticated admin session. The provider application queue and Needs catalog contained records. The legacy Providers and Commerce screens advertised stub records, Settings displayed a future-phase placeholder, and Community used sample data. The live content report list returned a server error. The redesigned workflows were exercised separately against the actual API and a disposable PostgreSQL database.

## Kept workflows

| Admin destination | Admin task and API | Effect in Knock |
| --- | --- | --- |
| Dashboard `/` | Review permission-filtered queue counts and recent review/publishing activity with `GET /admin/dashboard`. | Each count opens the same queue an operator acts on. |
| App users `/app-users` | Search and inspect account status via `GET /admin/app-users` with `users.read`. | Read-only account support. |
| Providers `/providers`, `/providers/:id` | Inspect submissions, confirmed location and decisions via `GET /admin/provider/applications[/id]` with `provider.read`. Approve, request changes, or reject via `POST /admin/provider/applications/:id/review` with `provider.verify`. | Approval activates the owner's business and eligible Needs listings. Changes and rejection appear in Businesses and notify the owner. |
| Service categories `/catalog/categories` | Edit groups, service categories, subcategories, order and visibility via `/admin/catalog/trees` and `/admin/catalog/categories`. Reads require `catalog.read`, writes require `catalog.write`. | The Needs app reads `/v1/catalog/snapshot` and refreshes on launch, foreground and its active refresh interval. Hiding a parent hides its children. |
| Listing fields `/provider/form-schemas`, `/provider/form-schemas/:id` | Inspect and save service-specific provider fields via `/admin/provider/form-schemas` with catalog read/write permissions. | Provider registration uses the resolved field schema from `/v1/provider/form-schemas/resolve`. |
| Service banners `/cms` | Replace a banner image via `/admin/stubs/banners/:id/hero-media` with CMS and Media Library access. | Needs → Health uses the first published image delivered by `/v1/media/banners`. The legacy endpoint name is still connected to this screen. |
| Service bookings `/bookings` | Inspect or update a booking via `/admin/bookings` with catalog read/write permissions. | Customers see the booking changes through `/v1/bookings`. |
| Trips `/trips`, Trip bookings `/trips/bookings` | Maintain trip listings and booking status via `/admin/trips/trips` and `/admin/trips/trip-bookings` with catalog read/write permissions. | Trip availability and booking status are read from `/v1/trips`. |
| Courses `/courses`, Enrollments `/courses/enrollments` | Maintain courses and inspect or update enrollment status via `/admin/courses` with catalog read/write permissions. | Course listings and enrollment status come from `/v1/courses`. |
| Clips `/reels` | Upload, preview, review and publish with `/admin/reels` and `/admin/media`; existing CMS and moderation permissions govern actions. | Clips reads the public reel feed. Published, ready, unrestricted clips are eligible for delivery. |
| Content reports `/moderation` | Resolve open Clip or content-post reports via `/admin/moderation/reports` with `moderation.act`. | A removal restricts the reported content from delivery. Reporter/creator effects follow the selected decision. The general report queue covers reported posts, including Flash; no standalone Stories publishing screen was added. |
| Communities `/communities` | Inspect communities and their post reports via `/admin/communities` with `catalog.read`. Report detail and resolution also require `moderation.act`. | Decisions that remove a post affect the corresponding community feed. |
| Event review `/explore/events` | Inspect and review events via `/admin/explore/events` with `catalog.read` and `moderation.act` for decisions. | Public approved events become eligible for Explore; restricted audiences keep their visibility rules. |
| Media Library `/media` | Manage uploads, moderation, and archive with `/admin/media` permissions. | Approved, attached media can be delivered to corresponding app surfaces. Upload alone does not publish a record. |
| Products `/shop/products`, `/shop/products/:id` | Preview seller products and review them via `/admin/shop/products` with `catalog.read` and `moderation.act` for decisions. | Reviewed public products become eligible for Shop and Explore via `/v1/shop/products`. The confirmation reflects the requested audience. |
| Shop catalog `/shop/catalog` | Manage operator products and categories via `/admin/shop/products` and `/admin/shop/categories` with catalog read/write permissions. | Published records can appear in mobile Shop. |
| Orders `/shop/orders` | Inspect or change order status via `/admin/shop/orders` with `catalog.read` and `orders.manage`; updates also require `catalog.write`. | Customers read their order history/status from `/v1/shop/orders`. |
| Influencers `/influencers` | Manage campaigns and moderation via `/admin/influencers`. Reconcile commissions, settlements and payouts via `/admin/influencers/commerce` under `orders.manage`. | Campaign state changes affect influencer offers/promotions. Status and ledger updates affect the influencer commerce workflow. |
| Admin roles `/users` | Inspect admin accounts and change role assignments via `/admin/users` and `/admin/roles`. Assignment requires `roles.manage`. | Changes admin authorization. No customer-facing surface. |
| Audit log `/audit` | Read administrative actions via `/admin/audit-logs` with `audit.read`. | Administrative traceability. |
| App interests `/interests` | Maintain interest catalog via `/admin/interests` and catalog permissions. | Interest options are read by mobile onboarding via `/v1/interests`. |
| Test notifications `/notifications` | Look up an app account, inspect recent notifications, and send a test via `/admin/users/mobile` and `/admin/notifications` under catalog permissions. | The selected test recipient receives a notification when delivery is configured. |
| Sign-in `/login` | Start an admin session through `/auth/admin/login`. | Administrative sign-in only. |

## Merged and removed screens

| Former destination | Disposition | Reason |
| --- | --- | --- |
| `/provider/applications`, `/provider/applications/:id` | Redirect to Providers and provider review with query context preserved. | Pending, approved and other applications share the same operator workflow. The old `/providers` stub profile-media editor had no marketplace consumer. |
| `/catalog/trees` | Redirect to Service categories with the Groups view selected. | Groups, services and their children share ordering and visibility rules. |
| `/operations` | Redirect to Dashboard. Its destinations live in the sidebar and dashboard. | It duplicated links to bookings, providers and moderation. |
| `/commerce` | Redirect to real Shop orders. | The old page attached gallery assets to stub products that are separate from the mobile Shop catalog. |
| `/community` | Redirect to Content reports. Explore event review is a separate real queue. | The Explore, Teams and Challenges views only modified in-memory sample data. |
| `/communities` sample screen | Replaced in place with the real communities and post-report workflow. | The previous screen used sample data and placeholder actions. |
| `/settings` placeholder | Redirect to Admin roles. The Settings group also links to the real audit, interest and notification tools. | The placeholder controlled no app settings. |

## Demonstration

| Workflow | Admin action | Observed result |
| --- | --- | --- |
| Dashboard | Open the Pending review product count, approve the queued product, and return to the dashboard. | The filtered queue opened, the pending count dropped to zero, and Recent activity showed the approval. |
| Provider review | Approve Harborlight Pilates Studio after checking its location, service, and optional registration fields. | Decision history recorded approval. The owner's Businesses API returned the active profile and approval notification. A separate iPhone account opened the approved profile and saw Yoga & Meditation and Central Bengaluru. |
| Service categories | Move the seeded Yoga & Meditation tile ahead of Gym & Personal Training, then hide and republish it. | The mobile catalog snapshot changed after each action. The iPhone displayed Yoga & Meditation first under Fitness & Beauty Spa. The original seed order was restored after verification. |
| Shop review | Approve a seller product with a real uploaded image while the iPhone is on the matching Shop search. | The same search went from one result to two after refresh. The second product opened to a native detail page with its price, description and purchase action. |
| Content reports | Remove a reported Flash post through the real moderation endpoint. | Its image preview loaded during review. The post disappeared from the mobile Flash feed API. |

The admin and API type checks and production admin build passed. Provider and Shop integration tests used disposable PostgreSQL. Access checks verified anonymous requests, mobile sessions, read-only roles, role changes on existing sessions, and inactive admins. The wider API suite passed 311 tests, skipped 3, and failed the same two nutrition qualification tests when rerun from the baseline revision.
