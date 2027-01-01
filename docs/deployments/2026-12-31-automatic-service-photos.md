# Automatic Google service listings and photos

The Android category screen now loads eligible live Google listings automatically. This applies to the 53 provider categories supported by the Puducherry live search rollout. The existing region and category eligibility rules remain in effect. The entertainment topics remain hidden.

The client starts one request while the category screen is focused. Reopening a category or changing region loads the corresponding results. Map toggling shares the current results. Background focus and reconnect events do not trigger refetches. Errors offer an explicit retry. Google response data remains temporary.

Photo metadata is fetched for visible cards through an authenticated API endpoint. The endpoint accepts only Place IDs recently returned to that viewer and permits one photo exchange per search result. Photo names and image URLs are not saved in the database. Ratings and counts display independently of photo availability. Existing photo rendering handles image failures and displays Google and contributor attribution.

Production API image is `anticlock-api:py-auto-photos-20261231`. The release folder is `/root/knock-py-auto-photos-20261231`. Three compiled Google service modules were overlaid on the prior production image. The admin image was unchanged. The new API is compatible with the prior Android client.

Validation passed for 24 API tests and 157 mobile tests, plus contract, API and mobile type checks. Production API health returned 200 with zero container restarts. The existing 1,146 imported listing fingerprints were unchanged.

The emulator connected directly to production using the local debug bundle. Opening Yoga & Meditation showed listings without a search tap. Visible branch photos, credits, ratings and review counts loaded. Search and photo requests returned HTTP 200. The map used the same result set.

No Play Store upload was made. Installed Android clients need a future app build for the automatic loading change.

If this API release is still current, application rollback can be performed from the release folder in Bash with `source ./config.sh` followed by `switch_service api old`. This restores the previous `py-live-services-20261231` API. No database rollback is required.
