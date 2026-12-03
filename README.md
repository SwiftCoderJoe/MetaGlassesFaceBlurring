# Face blurring PoC

A local image and camera proof of concept. Choose a JPEG, PNG, or WebP image, or start a camera, detect faces on your device, and download a PNG with the blur written into its pixels.

## Run locally

Use Node.js 22.12 or newer and a current desktop Chrome browser.

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite, usually http://127.0.0.1:5173. Choose an image, drop one into the preview, or try a bundled NASA sample. The image is processed automatically. Download PNG becomes available after processing succeeds.

For live capture, choose **Live camera**, select a camera, and click **Start camera**. Allow camera permission when prompted. The preview shows completed processed frames, with face count, processed FPS, and capture-to-preview latency. **Take snapshot** prepares a PNG from the processed preview; **Download PNG** saves it. Camera capture requests no audio. Stop, source changes, and errors clear both preview and download. Hiding the page releases the camera; returning starts a fresh processing session. Camera access requires localhost or HTTPS.

The input limit is 20 MB, 12 megapixels, and 8,192 pixels on either side. JPEG EXIF orientation is applied. Transparent inputs are flattened onto white, and export creates a fresh PNG without the original metadata. Your original file is unchanged. Animated formats beyond the first decoded frame are not a video-processing feature.

## Registered people and consent

Open **Registered people**, enter a name, and add face samples from photos or the camera. Each sample must contain exactly one clear face. **Request consent** creates a *pending* registration and a consent link to send to that person. They stay blurred until they open the link and approve it.

The consent page (`consent.html`) stands in for the platform's own site. The person can approve or decline there, and later revoke from the same page without involving the wearer. Their browser creates the revocation secret, so the wearer never holds it. The wearer can also **Remove** someone at any time.

This follows the local-cloud hybrid design. The simulated service at `/api/registrations` (`server/`, part of the Vite dev/preview server, saved to `.data/registrations.json`) stores only a registration ID, its status, timestamps, and hashes of the secrets. Names and face descriptors stay on the wearer's device in IndexedDB. The device syncs every 5 seconds. Revoked, declined, expired (pending for over 24 hours), and unknown registrations have their face data deleted from the device. If the device has not synced in the last 60 seconds, it exempts no one and blurs everyone until it reconnects.

Face descriptors are 128-number vectors from face-api's port of the dlib ResNet model. Matching uses a strict Euclidean threshold of 0.45, below the usual 0.6, because a false match would leave a non-consenting person visible. Unknown faces stay blurred, as do faces that are too small, lack eye keypoints, fail recognition, or exceed the per-frame budget of 4. A face that disappears briefly is blurred during the 150 ms retention period, even if it is registered. The recognition model loads only once someone is registered.

Demo limits: there are no accounts, so whoever holds the consent link can approve, including the wearer. A real platform would deliver the link to the person's verified account. Stored descriptors are not yet encrypted at rest. The static production build does not include the service; use `npm run dev` or `npm run preview`.

## Implemented milestones

1. **Vision validation:** pinned MediaPipe Tasks Vision 1.2.3 and BlazeFace full-range model version 1; worker-based inference; CPU/GPU and IMAGE/VIDEO comparisons with real images and annotated face regions.
2. **Local image workflow:** file selection and drop, face detection, padded Gaussian blur, processed preview, PNG download, orientation handling, cancellation, failure states, and resource cleanup.
3. **Camera workflow implementation:** camera selection and permission handling, bounded frame capture, VIDEO-mode worker inference, matching immutable source pixels and detections, 150 ms geometric mask retention, processed-only snapshots, and cleanup on stop, switching, hidden pages, disconnects, and failures. Deterministic lifecycle checks pass; the new browser scenarios and physical-camera acceptance gate remain unverified in this environment.

The app uses the CPU delegate with a 0.52 confidence threshold. Wide/tall photos with an aspect ratio of at least 1.65 receive two additional overlapping detection passes. Live camera frames use one full-frame detection pass at every aspect ratio, avoiding extra shifted crop candidates in the live result. Duplicate regions are merged conservatively, then expanded by 35% on each side. These choices require broader evaluation before production use; the photo settings came from the small smoke set.

Camera frames are scaled to fit within 1280 × 720 without upscaling. Only one frame is in flight, and new capture is scheduled after processing completes. Each frame produces one VIDEO-mode inference call. The photo-only crop recall aid is not used for live capture, so small or distant faces can have lower recall than in a wide photo. Active tracks smooth small box fluctuations and snap to larger movements instead of unioning historical positions; after a missed detection, the last box is retained for up to 150 ms. A newly entering face must still be detected. Inference or frame stalls stop capture after 5 seconds; model startup has a 30-second timeout.

VIDEO-mode results in the saved vision report exercise repeated fixture frames and predate the change to one full-frame live inference. They include crop passes on wide/tall fixtures and do not validate the current live pass policy, live-camera accuracy, sustained performance, or the head-movement acceptance gate. See the validation report for the current verification boundary.

## Validate

```sh
npm test
npm run test:e2e
npm run build
```

Unit tests cover mask retention, worker protocol validation/timeouts, camera permission cancellation, and pipeline failure/cleanup behavior in addition to image geometry and Gaussian blur. Browser tests use an installed Google Chrome and start/reuse the local Vite server. Image scenarios cover actual model inference, exported pixels, all five group-photo faces, the wider-scene path, orientation, errors, cancellation, no-face output, Gaussian fallback, network locality, and mobile layout.

Camera browser scenarios use synthetic Canvas capture streams, including a portrait with the real model, plus deterministic worker failures. They exercise processed snapshots, camera switching, denial, late permission grants, hidden-page lifecycle, disconnects, timeout, and mobile layout. They request no physical webcam access. Run these tests before accepting camera support; this environment blocked both binding the local server port and launching Chrome, so these scenarios have been discovered and type-checked but have not been executed here.

With the development server running in another terminal:

```sh
npm run validate:vision
```

The vision check compares full/short-range models, CPU/GPU delegates, and IMAGE/VIDEO modes, writing `artifacts/vision-validation.json`. Its exit status is based on full-range CPU results: expected counts, annotated face matches at IoU >= 0.5, and at least 95% padded-mask coverage. Comparator configurations are reported even when they fail those targets. Warm timings use five runs after a warm-up; they exclude worker/model startup.

For an installed current Edge browser, optionally run:

```sh
TEST_EDGE=1 npm run test:e2e -- --project=edge
```

Saved vision results record Chrome 157 on an Apple M1 Pro. Current image regression and camera browser runs are blocked in this environment. Edge remains an optional test project; the earlier installed Edge 126 was older than the supported target. Safari has not been validated. Browser tests exercise the Gaussian fallback independently of native Canvas filter support.

See [the validation report](docs/VALIDATION.md) and [the implementation plan](docs/IMPLEMENTATION_PLAN.md).

## Architecture

| Location | Responsibility |
| --- | --- |
| `src/sources/image.ts` | Local decoding, input limits, EXIF orientation |
| `src/sources/camera.ts` | Video-only camera acquisition, late-grant cancellation, source release |
| `src/vision/` | Typed worker adapter and normalized face-region contracts |
| `public/vision-worker.js` | Classic worker, MediaPipe model lifecycle, overlapping crops, conservative duplicate merging |
| `src/policies/IdentityPolicy.ts` | Blur everyone, or blur everyone except confident matches to registered people |
| `src/identity/` | Aligned face crops, descriptors, matching, on-device registry with status sync, enrollment samples, service client |
| `src/consent/`, `consent.html` | The registered person's approve / decline / revoke page |
| `server/` | Simulated registration service (IDs, statuses, secret hashes only) and its Vite middleware |
| `src/tracking/MaskTracker.ts` | Temporary geometric association and 150 ms retention of the latest box; links masks to the current detection so identity decisions apply per frame |
| `src/rendering/` | Padded geometry, pixel-tested native blur, bounded separable Gaussian fallback, PNG encoding |
| `src/pipeline/processImage.ts` | Own immutable source pixels, cancellation, matching detection results, cleanup |
| `src/pipeline/CameraPipeline.ts` | One frame in flight, immutable snapshots, matched inference/rendering, failure cleanup, processed snapshots |
| `src/app/` | Image/camera source controls, processed-only previews, status, downloads |

The classic worker is intentional: the MediaPipe WASM loader uses `importScripts`. The runtime, WASM, and models are served from the app's own origin. `npm ci` runs `scripts/prepare-assets.mjs`, verifies model SHA-256 values, and copies the matching pinned runtime. Models are included; they are downloaded from versioned URLs only when missing. Provenance is in `public/models/manifest.json`.

No inference service, account, API key, database, telemetry, or external font is required. The app keeps raw pixels transiently in memory; no image is uploaded or written to browser persistence. Preview and download both use the encoded processed output. Changing or clearing the source invalidates prior work. Invalid input or failed inference disables output rather than falling back to the original.

## Limits

Registration uses face recognition, but it has only been checked on the bundled samples, where registering a portrait leaves the five-person crew photo blurred. Real accuracy across people, lighting, and angles has not been measured, and neither has the frame-rate cost on the live camera. Detection can miss faces, especially small, obscured, rotated, or distant faces. Blur does not guarantee anonymity; clothing, context, names, and other details remain visible. Review every result before sharing.

The smoke set contains two real source photos, a wider-scene derivative, and a uniform no-face control. Its successful results are not an independent accuracy benchmark or the 30-image evaluation planned for milestone 5.

The future glasses path requires native capture/rendering adapters. A phone companion processing frames from Meta's toolkit is distinct from processing inside the glasses before raw data leaves them.

## Assets and licensing

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Model and runtime license text is served under `public/licenses/`; sample origins and manual annotations are documented in `tests/fixtures/README.md`.
