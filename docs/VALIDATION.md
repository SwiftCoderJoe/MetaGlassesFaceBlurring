# Meta Face Blurring validation

> **Historical note (December 2026):** this is an internal development record. The NASA sample photos, annotations, and `npm run validate:vision` script it refers to have since been removed from the repository, as has the image-upload tab. See the top-level README for the current app.

Updated November 20, 2026.

## Current verification

| Check | Result | Scope |
| --- | --- | --- |
| `npm test` | Passed: 40 tests across 6 files | Geometry, Gaussian fallback, geometric mask retention, camera acquisition/cancellation, worker protocol/timeouts, camera pipeline lifecycle, and the shipped worker's inference pass policy using deterministic substitutes |
| `npm run build` | Passed | TypeScript checking of source and tests, plus production Vite build |
| `npm run test:e2e -- --list` | Discovered 19 tests | 10 image scenarios and 9 newly added camera scenarios; discovery is not execution |
| `npm run test:e2e` | Blocked before tests | The environment rejects listening on `127.0.0.1:5173` with `EPERM`; a direct headless Chrome startup also exits with `SIGABRT` |
| Real-model vision evaluation | Saved results available | `artifacts/vision-validation.json`; this continuation did not rerun or overwrite the report |
| Physical camera / movement / sustained performance | Pending | No claim that the camera milestone's real-world acceptance gate has passed |

The unit suite checks that a delayed inference result cannot publish after Stop, that rendering uses the same captured pixels as inference, and that only one frame is in flight. Mismatched frame IDs, renderer errors, disconnects, and frame stalls clear the processed canvas and stop resources. Snapshot export before a processed frame is rejected; stopping during PNG encoding invalidates the result. Mask tests cover jitter smoothing, large-movement snapping, brief miss retention, independent faces, expiry, and resets. Camera source tests cover denial messaging, video-only constraints, cancelled first-frame waits, playback failure, startup timeout, and releasing a late permission grant.

These tests use deterministic substitutes for media/Canvas/worker boundaries. They validate lifecycle behavior, not the real camera, browser compositor, model accuracy, or physical movement.

## Shifted duplicate reported in live mode

A user reported a second live detection directly to the right of their face, moving with them, while photo mode did not show the issue. The displayed live count reads `result.faces.length` before mask tracking; retention does not add to that number. Both sources use the same pinned full-range model, CPU delegate, and 0.46 threshold. The relevant difference is that a typical 16:9 camera frame activated two overlapping crop passes (at an aspect-ratio threshold of 1.65), while a 4:3 photo did not. Each crop adds a different source offset to its detections. A duplicate or mislocated crop candidate can therefore survive merging as another face to the right. This is a suspected explanation, not a reproduction of the user's camera input.

Live VIDEO inference now runs only on the full frame. Photo IMAGE inference keeps its existing overlapping crops. The change removes that additional candidate/coordinate path without raising the confidence threshold, suppressing disjoint full-frame detections, or limiting the app to one face. Worker tests execute `public/vision-worker.js` in a JavaScript VM and check one VIDEO call per frame for wide, tall, and 4:3 inputs; they also preserve photo crop-coordinate mapping and two genuine full-frame detections using substituted model outputs.

The real-model camera browser scenario now uses a 1280 × 720 synthetic source and moves the portrait left and right, checking the processed frame's marker before checking the face count. Its execution and confirmation on the reporting webcam remain pending. Single-pass live recall on small/distant faces may be lower than photo multipass recall and must be evaluated. The existing vision validation target has not been relaxed.

## Saved vision evidence

The report records Chrome **157.0.8103.40**, an **Apple M1 Pro**, and **darwin 27.2.0 arm64**. Its timestamp is preserved in the JSON. Model/runtime versions and SHA-256 values are pinned in `public/models/manifest.json` and `package-lock.json`.

These saved results predate the single-pass VIDEO change. Their VIDEO runs included overlapping crops for wide/tall inputs. They remain historical evidence for that earlier policy and do not establish current full-frame VIDEO recall; rerun `npm run validate:vision` to measure the current policy against the unchanged targets.

Full-range BlazeFace, CPU delegate, confidence **0.46**, and mask padding **35% per side** produced these saved results:

| Fixture | Expected / detected faces | IMAGE mean inference | VIDEO mean inference | Minimum annotated mask coverage |
| --- | --- | --- | --- | --- |
| Portrait (`astronaut`) | 1 / 1 | 9.64 ms | 9.22 ms | 100% |
| Group (`crew`) | 5 / 5 | 15.82 ms | 11.48 ms | 100% |
| Wide group derivative (`wide`) | 5 / 5 | 36.50 ms | 36.30 ms | Approximately 100% |
| Uniform control (`no-face`) | 0 / 0 | 8.82 ms | 8.92 ms | Not applicable |

All annotated faces matched at IoU ≥ 0.5, with no false positives in the selected CPU configuration. Each timing is the mean of five warm runs after a warm-up; it excludes worker/model startup, capture, rendering, and export. VIDEO mode here repeats still-image fixtures and supplies monotonically increasing timestamps. These numbers are not live-camera FPS or end-to-end latency.

Full-range GPU produced an extra detection in the group photo in both modes. Short-range CPU missed all five annotated group/wide faces at the matching threshold; short-range GPU also missed most group/wide faces. Those comparator failures are retained in the report. The smoke set contains two independent photos, one derived scene, and a uniform control. It does not establish broader accuracy, demographic parity, or the planned 30-image acceptance target.

## Camera browser scenarios ready to run

`tests/e2e/camera.spec.ts` supplies repeatable synthetic camera streams from a Canvas, rather than accessing a physical webcam. One scenario uses the actual pinned model with a portrait and checks changed face-region pixels in a downloaded processed PNG. Other scenarios use a deterministic worker to exercise denial, a permission grant after Stop, camera/source switching, hidden-page cleanup and resume, disconnects, inference errors, timeouts, and mobile layout. Browser request observation checks locality in the real-model scenario.

The synthetic source and visibility events allow reproducible lifecycle testing, but do not establish real permission prompt behavior, browser background throttling, hardware selection, motion recall, or five-minute performance. Run the browser suite in an environment that permits Chrome and a localhost server before accepting these scenarios.

## Remaining acceptance work

- Execute the complete 19-scenario Chrome browser suite after the shared renderer refactor and camera changes.
- Try real cameras: Start/Stop, permission denial and recovery, multiple devices, unplugging, ordinary head movement, multiple people, and entering/leaving faces.
- Evaluate quick turns, brief misses, occlusion, and small/distant faces. Retention cannot protect a face that was never detected or predict where an undetected moving face will appear.
- Measure at least five minutes of live capture, including processed FPS, p95 capture-to-preview latency, resource growth, and source/visibility changes. The planned target remains ≥ 15 FPS at 1280 × 720 and p95 ≤ 150 ms on a recorded reference machine; no measured claim is made here.
- Assemble the planned 30 permitted annotated images and report precision/recall separately from mask coverage.
- Run current Edge and a Safari smoke test; record failures and fallback behavior.

For local validation, run `npm test`, `npm run test:e2e`, and `npm run build`. With Vite running, `npm run validate:vision` regenerates the saved model comparison report. Read `tests/fixtures/README.md` for fixture provenance and annotation scope.
