# Knock mobile location picker

## Migration checklist

| Entry point | Where the choice goes | Regression coverage |
| --- | --- | --- |
| Shop browsing | The existing Shop-only discovery store. A manual choice carries the canonical place ID. Current-location changes keep the existing Shop session behavior. | Shop picker and discovery tests |
| Needs service listings and Hospitals & doctors | The existing service browsing area. The selected district, ward, city or radius feeds the existing listing and map queries. | Service category and service directory tests |
| Needs local directory | The directory’s draft district and ward. Apply filters commits them alongside the existing category. | Local directory tests |
| Needs Fitness Experts | The City/area filter draft. Apply commits it to the expert list. | Fitness Experts tests |
| Genie service suggestions | The current service-search clarification. The existing sharing confirmation governs whether coordinates are sent with a search. | Assistant tests |
| Edit profile and Influencer application | The calling form’s city or location field. The existing profile save or application submission persists it. | Edit profile and application tests |
| Nexus event and used product | The event venue or pickup area in the compose draft. The form still collects the venue address or pickup instructions. | Explore compose tests |
| Nexus team creation | The team location field in the creation form. | Code path checked |
| Clips | The clip composer’s location metadata. The external place lookup remains available for exact places. | Code path checked |
| Provider signup, business management, Shop application and Shop branch management | The selected area centers the existing map. The feature saves the address and confirmed pin through its own form. | Map picker component tests with iOS and Android platform settings |
| Service scheduling and business home visits | The visit area in the booking draft. The customer must provide a street address before booking. | Business booking tests and Schedule code path checked |
| Checkout | The shipping draft city, state and PIN. The street, recipient and phone are still required. The order keeps its own shipping address. | Checkout tests |
| Chat location | The area centers the location attachment map. An exact location still needs confirmation. | Chat location tests |

Nexus Explore has no area filter. Checkout owns address entry in this mobile codebase. The legacy diagnostics, lab and physio location bar shows informational copy.

## Device verification

- iPhone 16 running Knock Debug. Verified the Shop grid, View all, Tamil search, PIN 600004, direct selection of CIT Colony, reopen, and Close preserving the area. The original Shop area was restored after testing.
- iPhone 16 running Knock Debug. Verified the Hospitals & doctors area picker, GPS matching and confirmation, district drill-down and Back. A real hospital and clinic showed their respective photo placeholders. Loaded images kept their credit with the rating.
- iPhone 16 running Knock Debug. Verified selecting an area updated only the Edit profile draft, reopening marked it selected, and discarding left the saved profile unchanged.
- Android emulator running Knock Debug. Verified the Shop grid, View all, Chennai drill-down, Puducherry alias search and selection, restore on reopen, and the Needs and Fitness Experts entry points.

### Follow-up device checks

| Flow | iPhone 16 | Android emulator |
| --- | --- | --- |
| Nexus team, event and used product | Selected an area in each draft. Reopened the team picker and saw the selected area. | Selected an area in all three drafts. Product pickup still showed its separate details field. |
| Fitness Experts | Selected Chennai and applied the filter. The filters button showed one active filter. | Opened the shared picker from City or area. |
| Local Directory | Selected Puducherry and applied the filter. The listing showed the active area. | Navigated Back from the district level, selected Ariyalur and applied the filter to live results. |
| Scheduling | Selected Chennai for a home visit and verified the separate service-address field. | Selected Ariyalur for a home visit and verified the separate service-address field. |
| Business booking | Selected Coimbatore in an available provider’s home visit draft. | Selected Ariyalur for a real provider’s home visit. The street-address field stayed separate. |
| Provider application | Used an existing draft. Chennai centered the map, Confirm location stayed disabled, and Cancel returned to a form with no confirmed pin. | Ariyalur centered the business entrance map in an existing draft. The map still required a street address or exact entrance. |
| Influencer application | The approved account opened the influencer workspace. The editable application form was exercised in tests. | Covered by the application regression tests. |
| Chat attachment | Chennai centered the map. Attach location stayed disabled until an exact pin or address could be selected. | Ariyalur centered the map and Attach location stayed disabled. |
| Genie | Kept precise coordinates out of the search, picked Puducherry and saw the area and original plumbing category on the results screen. | Chose Use an area instead in a plumbing search, then applied Ariyalur and saw its active filter. |
| Checkout | Added a demo item, selected PIN 600004 and verified city, state and PIN filled while the street stayed blank. Removed the demo item afterward. | Repeated the demo checkout with PIN 600004 and the blank street. Removed the demo and confirmed the cart was empty. |
| Clips | Imported a silent test clip, selected Ariyalur and verified that reopening and closing the picker preserved the location in the draft. | Imported the same fixture, selected Ariyalur and verified the location when the picker reopened. |
| GPS and appearance | Verified location matching and confirmation in Hospitals & doctors. | Verified a simulated Chennai GPS fix, explicit confirmation, and an unsupported location with manual browsing still available. Verified the dark Shop picker after raising search placeholder contrast. Restored the emulator settings and Shop scope after testing. |

Android Back steps out of search and location drill-down before returning to the caller in chat, Local Directory and the business map. Approximate Android location now requests the Android network provider. The regression tests cover the approximate-permission branch, GPS errors, duplicates, artwork fallback, larger text, and the exact-address rules. Android status-bar colors now follow the app theme in Local Directory, Schedule, Nexus drafts and chat threads.

Business management and Shop branch management need an account with a live owned listing. The iPhone account’s business list contained provider drafts, with no Shop draft available during testing. Shop application and management share the exact-pin field covered by the map tests. The Shop application draft also has its own regression suite. Approximate-only permission and GPS timeout were verified in automated tests.

## Catalog and artwork

The picker combines the shared Tamil Nadu and Puducherry district catalog with the civic hierarchy and available directory and Shop results. Search indexes available Tamil names, aliases and PIN codes. Each named match includes its parent area when useful. The [location catalog](../../apps/mobile/src/shared/location/locationCatalog.ts) and [address index](../../apps/mobile/src/shared/location/locationAddressIndex.json) record the data sources. Manual area choices remain available from the bundled catalog during network and GPS failures.

Nine locations have original illustrated artwork keyed by canonical ID. Ariyalur, Chengalpattu, Chennai, Coimbatore, Cuddalore, Dharmapuri, Kanniyakumari, Madurai and Puducherry are listed in the [artwork manifest](../../apps/mobile/assets/location-artwork/manifest.json). Each entry records its landmark reference and Cloudflare R2 URL. The picker requests cached WebP thumbnails as rows render and falls back to bundled artwork. Other locations use a bundled illustration, with a location icon as the final fallback.
