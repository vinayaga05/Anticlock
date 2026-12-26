# Knock Social Studio suggestions

Open **Suggest metadata** in Composer and choose English or தமிழ் (Tamil). Select shared copy or a platform format, then select the fields to generate. Titles, captions, descriptions, keywords, and hashtags appear according to the destination’s supported fields.

Review each suggestion against the draft, edit it if needed, then apply, discard, or regenerate that field. Applied fields become ordinary draft edits. Use the existing Save draft and publish review when you’re ready. Suggestions expire in the editor after 15 minutes, and changing the underlying draft can require fresh suggestions. Manual editing and publishing stay available during provider errors, quota limits, and disabled generation.

## API settings

Run the usual API database migration before enabling suggestions. Configure these values on the API. The website uses the existing same-origin Studio proxy.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SOCIAL_STUDIO_ENABLED` | `false` | Enables the Studio API |
| `SOCIAL_STUDIO_AI_ENABLED` | `false` | Enables suggestion requests for eligible business members |
| `SOCIAL_STUDIO_AI_DAILY_LIMIT` | `20` | Generation attempts per business across API replicas. Resets at midnight UTC |
| `SOCIAL_STUDIO_AI_MODEL` | Empty | Optional model override for suggestions within the active provider |
| `SOCIAL_STUDIO_AI_VISION_ENABLED` | `false` | Lets users approve one attachment for visual context with a supported OpenAI model |

Studio uses the active `AI_PROVIDER` and its existing API key, base URL, and model. The suggestion transport makes one bounded call without retries or provider fallback. OpenAI uses strict structured output on the configured models with documented schema support. Groq uses JSON Object mode. The API validates the requested fields and their limits before returning suggestions. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Groq JSON Object mode](https://console.groq.com/docs/structured-outputs#json-object-mode)

## Input and retention

The provider receives an explicit selection of composer inputs. This can include the current draft title and copy, language, destination, and any product details, tone, market, or transcript the user enters for this request. The suggestion path has no Social Inbox or customer-data lookup, assistant history, tools, or trend feed. Use authorized product and post details in the optional context fields and leave customer information out.

When vision is enabled, the editor asks the user to approve an attachment separately. The API checks business ownership and sends one small JPEG preview or representative video frame to a supported model from the GPT-4.1 or GPT-4o family. Original files, audio, and private storage URLs stay inside Knock. [OpenAI image inputs](https://developers.openai.com/api/docs/guides/images-vision)

Knock persists per-business UTC usage counters for this feature and prunes dates older than seven days. Suggestion text lives in the current editor until it is applied, discarded, or expires. Applied copy follows normal draft storage after saving. OpenAI requests set `store: false` for completion storage. Provider data controls, including abuse monitoring, still follow the configured account’s terms. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data) · [Groq data policies](https://console.groq.com/docs/your-data)

## Verification before rollout

Local tests use mocked providers. Verify the selected model with approved staging draft content in both languages before enabling the feature for staff. Check field-by-field application, blank and invalid output, exhaustion at the daily limit, cross-business attachment attempts, and the manual editing path while generation is unavailable. If enabling vision, confirm the opt-in preview and check that the provider receives only one derived JPEG for the selected attachment. Keep the flags off until those staging checks pass.
