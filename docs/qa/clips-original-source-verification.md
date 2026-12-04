# Clips original video and preloading verification

Verified on 3 December 2026. Implementation is local; the production API and mobile apps have not been deployed. Existing unrelated workspace changes were preserved.

## Where quality was lost

The first potential change was gallery selection: `clipMediaPicker.ts` requested `formatAsMp4: true` and the `compatible` representation. On iOS this requests conversion before the editor receives the file. Whether a particular selected video lost quality at that stage was not measured against the old picker. The [picker documentation](https://github.com/react-native-image-picker/react-native-image-picker#options) confirms these conversion options.

The first confirmed resolution reduction in the application was the mandatory native editor export. Both exporters limited the long side to 1920 and the short side to 1080, including untouched videos. A normal 3840×2160 source therefore became 1920×1080 before upload. Android also requested a fixed 6,000,000 bits/second H.264 encode. This can lower bitrate even for a 1080p source. Our detailed 1080p sample is about 11.47 Mbps and the 4K sample about 42.78 Mbps.

Camera capture uses VisionCamera's default Full HD target and writes MP4. `getVideoInfo` reads the recorded file's dimensions. The subsequent mandatory editor export was an unnecessary second encode even for a single untouched take. Preserving the captured file does not add detail beyond the camera's negotiated recording resolution.

R2 upload completion already copied validated bytes from `upload.*` to immutable `original.*`; it did not resize or encode them. Consequently an old object named `original.mp4` can still contain the editor's compressed output. A separate configured Stream ingest path could also transcode mobile uploads, and the client preferred HLS over the feed's primary URL. Neither a per-reel Stream history nor a historical production storage inventory was audited.

## Upload and feed changes

The path is gallery/system camera → `ClipSource` → native editor preparation → `ClipComposerScreen` → `uploadContentMedia` → `/v1/content/uploads` → direct object PUT → completion/signature/checksum validation → R2 server-side promotion → content feed → mobile mapper → `VideoPlayer`.

- Gallery selection requests the current representation without MP4 conversion. MP4 and MOV are accepted through the picker, upload contract, signature validator and storage extension mapping.
- A single untouched file bypasses AVAssetExportSession/Media3 Transformer. Its URI, bytes, codec and dimensions are retained. Unknown Android content-provider lengths use an exact file copy instead of triggering an encode.
- Actual trims, concatenation and audio edits still render the requested edit. Rendering has no implicit 1080p size limit or fixed Android 6 Mbps bitrate. Upload itself never encodes or resizes the supplied file.
- Untouched non-H.264 or MOV sources get a separate H.264 compatibility file during preparation. The original is uploaded first. The compatibility upload references it through `media_assets.source_media_id`, with owner/readiness/visibility checks. Covers remain separate image assets.
- New mobile content uploads always use object storage, including deployments with the old `CONTENT_VIDEO_PROVIDER=stream` setting. Existing Stream playback remains supported.
- Feeds expose `playback.originalUrl` and `playback.compatibleUrl`; profile media exposes the same separate URLs. The main URL remains the original object URL. Mobile feed, profile and legacy mappers prefer the explicit original when available.

## Preloading and playback checks

The adjacent player is enabled in release builds. Suitable connected Wi-Fi, Ethernet and 4G/5G networks qualify, including metered cellular networks. Weak Wi-Fi, older cellular connections and offline states retain the existing network gate. A buffering or paused current reel suppresses adjacent preparation.

Only the current reel and one adjacent reel hold players. The next player receives the same original URI that it will play after promotion. It stays paused and muted during preparation and pager movement; committing the page promotes the existing instance. iOS requests one second of forward buffering while preparing; Android uses the existing bounded five-second buffer configuration. These native buffering targets are not exact download byte limits.

The poster remains until `onReadyForDisplay` signals the first frame. `maxBitRate` is explicitly unlimited, the 800 kbps initial bandwidth estimate was removed, and there is no forced lower-resolution track selection. An original-format decoder error or a confirmed missing original (404/410) switches to the separate compatible URI once. Other transport/authentication errors retain the original retry/refresh path. See the native player's [props](https://docs.thewidlarzgroup.com/react-native-video/docs/v6/component/props/) and [first-frame event](https://docs.thewidlarzgroup.com/react-native-video/docs/v6/component/events/#onreadyfordisplay) documentation.

## R2 source integrity check

Detailed moving synthetic samples were uploaded through the real presigned PUT and R2 promotion implementation, downloaded again, and compared byte for byte. Both matched exactly, so their encoded resolution and bitrate also remained identical.

| Sample | Encoded dimensions | Video bitrate | File bytes | Original and R2 SHA-256 |
| --- | --- | --- | --- | --- |
| H.264 portrait, 5 seconds | 1080×1920 | 11,473,054 bps | 7,220,873 | `5d555a1f68e909f315eee8c39e933ee1eb1c011fbdc8907a3e0a7895ff9d31be` |
| H.264 landscape, 5 seconds | 3840×2160 | 42,780,945 bps | 26,740,894 | `ea595c955e834c4009121fadde0bb2b6001d069d2a8d9e0455523cbb3623b6fe` |

## iOS device check

An isolated QA app ran the production native editor and `VideoPlayer` on a connected physical iPhone 16. Both H.264 samples retained their original URI, file size and dimensions. The player rendered the original signed R2 URLs. The 4K first frame was prepared before the programmed page swipe and the promoted player reported `prepared: true` without loading another source.

A separate 1080×1920 HEVC/MOV sample retained its original URI and 3,393,960 bytes. Its separate compatibility output was copied out of the QA app and inspected with ffprobe: H.264, 1080×1920, approximately 16.57 Mbps.

## Android check

The Android emulator passed the same original-file and original-R2 playback checks. The next 4K player prepared its first frame before the programmed page swipe and reported `prepared: true` on promotion. An emulator screenshot also confirmed playback and the QA completion state.

The HEVC/MOV source retained its original URI and byte size. Its separate output was H.264 at approximately 7.64 Mbps, coded as 1920×1080 with a −90° rotation, preserving the original displayed 1080×1920 resolution.

Physical Android verification remains unverified, as requested after discovering that only an emulator was connected. The device tests used injected synthetic files and a QA pager around the production player; they did not manually publish a clip through the full gallery/camera UI. Decoder-triggered source switching and the production feed's pager ownership/retention logic were covered by regression tests. No unsupported-codec failure was induced on the iPhone itself, and its poster transition was not visually inspected.

## Automated verification

- 85 mobile tests passed across the player, feed, composer, picker, preloading, editor model, API mapping and upload suites.
- 36 API tests passed, including DB-backed upload preservation, MOV validation, source/rendition separation, ownership/visibility rejection, publishing and feed behavior.
- Contracts build and API/mobile TypeScript checks passed.
- iOS device and Android debug native builds passed. The standard Android debug artifact was rebuilt after the separate QA package run.

Machine-readable, sanitized evidence is in [clips-original-source-results.json](clips-original-source-results.json). It records exact R2 hash comparisons, native original-file results, matching original playback URLs, prepared-player promotion and codec probes. Signed URLs and device identifiers are omitted.

## Existing reels and release

An existing reel already pointing at its retained R2 master continues to use that object. Higher-resolution gallery originals were never uploaded by the former mandatory-export path, so those compressed uploads cannot regain missing detail from this player change. Existing 4K uploads made through that path were subject to the 1080p cap; 1080p uploads could also have lost bitrate, especially on Android. Recover an independently retained original if available; otherwise a re-upload is required. A production-wide list of affected reel IDs was not established.

Apply the API database migration adding `media_assets.source_media_id` before releasing the updated server, then distribute rebuilt native mobile apps. Production migration/deployment was not performed. Full manual gallery selection, camera capture and publication to a deployed API remain release QA steps.

Temporary R2 objects, isolated QA apps, emulator test files, the QA Metro server and the disposable PostgreSQL container were removed after verification. The original installed apps and their sessions were preserved.
