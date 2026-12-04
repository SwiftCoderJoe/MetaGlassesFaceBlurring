# Meta Face Blurring: web PoC implementation plan

> **Historical note (December 2026):** this is an internal development record. The NASA sample photos, annotations, and `npm run validate:vision` script it refers to have since been removed from the repository, as has the image-upload tab. See the top-level README for the current app.

Date: November 20, 2026  
Status: Steps 1 and 2 implemented with saved vision smoke results. Step 3 camera workflow implemented with deterministic lifecycle tests; its browser and physical-camera acceptance gates remain pending. Source controls and camera metrics from step 4 are included. See [VALIDATION.md](./VALIDATION.md).

## 1. Goal and project context

Build a web app that detects human faces and blurs every detected face locally. For this PoC, "recognizing a face" means detecting its presence and location, without identifying the person.

The team's project presentation (not included in this repository) describes the longer-term goal on page 3: blur bystanders on the recording device while allowing registered friends and family to remain visible. It also asks about brief failures, recordings, reversibility, registration, and removal of registrations. These concerns inform the processing boundary and extension points below. The document's broader claims about law and AI training are project motivation, rather than assumptions this PoC will establish.

At planning time, the workspace contained the three-page presentation and no application code or existing dependency constraints.

Implementation update: the image app now uses full-range BlazeFace in a classic worker, a 0.46 confidence threshold, and 35% mask padding per side. Wide/tall images receive overlapping detection passes with conservative box fusion. These settings passed the small annotated smoke set; broader accuracy and live camera evaluation remain future work.

Camera implementation update: live capture uses a single full-frame VIDEO-mode inference per immutable frame, bounded 1280 × 720 capture, and 150 ms geometric mask retention. Active tracks smooth small box fluctuations and snap to larger movements instead of unioning historical positions; a missed detection temporarily retains its last box. Overlapping crop passes are restricted to photos after a report of a second live detection moving to the right of the real face. The crop path is the suspected cause; confirmation on the reporting camera remains pending. Full-frame live recall on small/distant faces still needs evaluation. Preview publication copies only a completed staging canvas. Snapshots copy that processed preview. Stop, source switches, hidden pages, and failures invalidate the session and release capture resources. Browser scenarios have been added, but the current execution environment denies a local server port and Chrome startup, so passing lifecycle unit tests do not complete the live-camera acceptance gate. Advanced blur controls, broader evaluation, sustained camera performance, and remaining browser checks are still pending.

## 2. Selected technologies

| Concern | Selection | Reason and implications |
| --- | --- | --- |
| Web application | React + TypeScript + Vite | A small client application with typed processing contracts and a static production build. React owns controls and lifecycle; the frame loop stays outside React rendering. [1] |
| Face detection | MediaPipe Tasks Vision, `@mediapipe/tasks-vision`, with BlazeFace full-range | Pretrained face bounding boxes and keypoints, with a model aimed at wider camera scenes. Full-range is a better starting hypothesis for the future outward-facing glasses camera than optimizing only for selfies. Validate that hypothesis in milestone 1. MediaPipe also exposes native Android and iOS tasks. [2] |
| Inference execution | Dedicated Web Worker; WebAssembly CPU baseline | MediaPipe's Web detection calls are synchronous. Isolate them from the UI. Benchmark the GPU delegate and use it only if it improves measured performance on the target browser; retain CPU support. WebGPU is not a prerequisite. [2][3] |
| Camera input | Browser `getUserMedia`, requesting video only | Standard permission-based camera access. Development uses localhost; remote access requires HTTPS. [4] |
| Repeatable input | Local image selection through the File API | Reproduce detection and blur cases without a camera. Files stay in browser memory. |
| Blur and presentation | Canvas 2D compositor with Gaussian blur applied to image pixels | A single processed output is suitable for both preview and downloads. Use `ctx.filter` where a pixel-level capability probe succeeds, with a small separable Gaussian implementation over face regions as fallback. Canvas filter support varies by browser. [5] |
| Export | Processed-canvas PNG download | Demonstrates that the downloaded image contains the blur. Local video processing and recording are a follow-up milestone. |
| Testing | Vitest for geometry and state behavior; Playwright for browser integration | Verify the behaviors that can expose raw pixels, alongside real-model evaluation on annotated examples. [6][7] |
| Delivery | Local Vite app first; static HTTPS hosting when needed | The app needs no inference server, API keys, account service, or database. Bundle model and WASM assets with the app. |

Use the current mutually compatible stable package versions when scaffolding, pin them in the lockfile, and record the exact model URL, checksum, license, and applicable attribution. Do not use floating `latest` model or WASM URLs at runtime. Serve the model and matching WASM files from the same origin as the application.

### Alternatives and tradeoffs

| Option | Decision |
| --- | --- |
| BlazeFace short-range | Keep as a benchmark comparator. Its documented focus is selfie and webcam scenes; do not silently substitute it for full-range and claim bystander coverage. [2] |
| Face Landmarker / face mesh | Bounding boxes provide sufficient input for rectangular blur masks. Add denser landmarks only if a later feature needs them. |
| ONNX Runtime Web with a custom detector | A credible replacement if full-range detection misses the agreed targets. It adds responsibility for selecting and validating a model and its preprocessing. Preserve an adapter so changing engines does not require rewriting the app. [8] |
| Python/OpenCV or cloud vision backend | Browser inference better matches this PoC's local-processing goal and avoids sending raw frames to a server. Native runtimes can be evaluated for the later phone application. |
| Server-rendered application framework | The PoC needs a camera, local inference, and a static UI; Vite is sufficient. |

## 3. PoC scope and user experience

The first usable version includes:

- A live webcam mode with Start, Stop, camera selection, and a processed preview.
- A local image mode using the same detector, policy, and compositor.
- Blurring of all detected faces, including multiple simultaneous faces.
- Strong default blur, padded face masks, and an optional advanced blur-strength control with a minimum effective blur.
- Face count, processed frames per second, processing latency, and clear loading/error states.
- A snapshot/download action that reads only the processed canvas.
- Optional detection outlines drawn over the processed preview for debugging.

Primary acceptance browsers are current desktop Chrome and Edge. Perform a Safari smoke test and report its support status. Feature-test worker inference and actual blur behavior; unsupported configurations must present a useful error or a verified fallback. Mobile-browser support is a later validation target, not an initial performance promise.

Face registration, identity matching, contact management, persistent biometric storage, and glasses integration are later milestones. The initial screen should describe the current behavior plainly: every detected face is blurred, and processing happens locally.

## 4. Processing design

Use separate modules for input, detection, mask retention, policy, and rendering. A frame has a unique ID, source dimensions, a monotonic timestamp, and an immutable pixel snapshot. Detection results carry the same ID. Normalized boxes use the unmirrored source coordinate system.

1. Load and initialize the detector and verify the compositor before enabling capture.
2. Capture a source frame into a bounded in-memory buffer. Send its snapshot to the detection worker and preserve the matching source pixels for rendering.
3. Detect every frame that will be presented. Permit one frame in flight; skip new capture opportunities while processing is busy. This bounds latency and memory instead of building a queue.
4. Convert detector coordinates to the shared coordinate system and expand each face box, initially by 20% of its width/height on each side, clamped to the image. Tune against annotated examples.
5. Associate boxes geometrically across frames, using intersection-over-union and temporary track IDs. Smooth small box fluctuations, snap to larger movements, and retain the last box for up to 150 ms after a missed detection to reduce brief flicker. Never union historical positions into an active mask. Reset state when switching sources or seeking.
6. Apply `BlurAllPolicy`, which marks every detected or retained face region for blur.
7. Composite the matching source frame into a staging canvas, blur the selected regions, and publish the completed result atomically to the visible output. Preserve enough crop margin around each region for the blur kernel. Scale blur strength with face size and output resolution.
8. Release source snapshots, transferred bitmaps, and temporary buffers promptly. Expose only the processed canvas to snapshot/export code.

Do not pair old detections with the latest live video frame. That can expose moving faces even when the detector itself works. If processing cannot keep up, reduce the processed frame rate or resolution while preserving frame/result correspondence.

The raw video element is an off-screen input, and the visible preview starts blank. On model errors, worker crashes, invalid geometry, or a processing timeout, clear or replace the output with a neutral frame and disable export until processing recovers. On Stop, source changes, or component disposal, stop camera tracks and clear processing state. Suspend capture while the page is hidden and require a new processed frame on resume.

An empty detection result is a valid model result and can still be a false negative. Brief mask retention reduces some misses after a face has been seen; it cannot protect a face that was never detected. This distinction must remain visible in evaluation and product claims.

### Minimal contracts and module boundaries

| Module | Contract / responsibility |
| --- | --- |
| `FrameSource` | Start/stop a webcam or load an image; yield frames with IDs, dimensions, and timestamps. |
| `FaceDetector` | Initialize assets; detect faces; return boxes, confidence, optional keypoints, and the source frame ID; dispose resources. |
| `MaskTracker` | Geometric association and short-lived mask retention. Track IDs are temporary and carry no identity meaning. |
| `BlurPolicy` | Return a blur decision per region. The PoC implementation always returns blur. |
| `BlurRenderer` | Render the matching frame with the selected masks and publish only completed output. |
| `PipelineController` | Own lifecycle, worker communication, cancellation, source-generation IDs, timeouts, backpressure, and metrics. Ignore results from disposed or replaced sources. |
| UI components | Source controls, processed preview, status, settings, and processed-output downloads. |

Suggested organization: `src/app/`, `src/components/`, `src/pipeline/`, `src/sources/`, `src/vision/`, `src/policies/`, `src/rendering/`, and `public/models/` plus `public/wasm/`. Keep tests next to modules and browser scenarios in `tests/e2e/`.

Mirror the finished webcam preview only for presentation if desired; keep detection, masks, and export in a consistent source coordinate system. Test resizing, image orientation, and aspect-ratio changes explicitly.

## 5. Implementation sequence

| Milestone | Work | Completion gate |
| --- | --- | --- |
| 1. Validate the vision path | Scaffold React/TypeScript/Vite. Pin assets. Initialize full-range BlazeFace inside a worker. Run real-model inference on single-face, group, and wider-scene images. Verify image and video task modes, coordinate outputs, and Canvas blur/fallback. Benchmark short-range and CPU/GPU where supported. | The selected full-range model works with the pinned Web task and detects the expected faces in the initial fixtures. Document failures and measured latency before building the full UI. If the model cannot load or misses the agreed easy cases, resolve the detector choice here. |
| 2. Complete the image path | Add local file selection, normalized boxes, padded masks, blur policy, compositor, image orientation handling, and PNG download. | Downloaded pixels contain blur over every fixture face and preserve the surrounding scene. No raw input path reaches the export function. |
| 3. Complete the camera path | Add camera permissions and selection, matched frame/result processing, mask retention, source cancellation, worker failures, and cleanup. | Faces remain blurred during ordinary head movement and multiple-face scenes. Start/stop, switching, and errors cannot publish an unprocessed frame. |
| 4. Make the demo usable | Add source tabs, loading states, status metrics, advanced blur control, responsive styling, keyboard-accessible controls, and actionable errors. | A new user can start the camera or choose an image, see the result, and download a snapshot without setup beyond browser permission. |
| 5. Evaluate and document | Run targeted automated checks, real-model accuracy evaluation, sustained camera tests, and supported-browser checks. Add setup instructions, model provenance, known limitations, and measured results. | Build/type checks and relevant tests pass; evaluation results and browser support are recorded against the criteria below. |

The first end-to-end vertical slice is a locally selected image with a downloadable blurred result. Complete that before adding the continuous camera loop. This isolates model, geometry, and rendering failures early.

### Optional follow-up: local video and recording

Add local video playback through `FrameSource`, then record only `processedCanvas.captureStream()` using a supported `MediaRecorder` MIME type. [9][10] Keep audio disabled initially. Measure output timing: live recording can duplicate completed frames and is not equivalent to a frame-accurate offline video transcoder. A later offline exporter would require explicit decoding, per-frame processing, and encoding. Reset detector timestamps and retained masks when seeking or replaying a clip.

## 6. Validation and acceptance criteria

Targets below are proposed PoC gates, not measured results or a production anonymization guarantee.

| Area | Acceptance criterion |
| --- | --- |
| Basic behavior | All annotated faces are detected and blurred on the small agreed smoke-test set of clear, frontal, single-face and group images. Include a no-face image. |
| Detection evaluation | Assemble at least 30 annotated, permitted images covering varying face sizes, lighting, skin tones, pose, glasses, occlusion, and background clutter. Report precision and recall at IoU >= 0.5, with counts and separate difficult-case results. Proposed minimum recall: 95% on the declared supported subset; failures remain documented. A small test set does not establish demographic parity. |
| Pixel coverage | Evaluate padded-mask coverage of annotated face regions separately from detector IoU. Pixel assertions verify blur changes face-region detail in downloads, leaves control regions unchanged, and does not depend on a DOM overlay. |
| Motion and lifecycle | Use reproducible video/fake-camera cases for entering/leaving faces, quick turns, temporary misses, overlapping faces, source switches, worker delays/crashes, and out-of-order or stale results. Test the first displayed frame and recovery frames. |
| Performance | On a recorded reference laptop in a supported browser, aim for >= 15 processed FPS at 1280x720 with 1-3 faces and p95 capture-to-presentation latency <= 150 ms after warm-up. Record model, delegate, browser, hardware, resolution, and five-minute-run behavior. If needed, use 640x360 and report the accuracy tradeoff. |
| Failure behavior | Denied camera permission, absent camera, missing model/WASM, unsupported blur, failed inference, and timeouts show actionable status and never fall back to publishing raw input. |
| Local processing | After first-party app/assets load, no frame, face crop, embedding, or image payload is sent over the network. Verify browser network traffic; exclude third-party analytics. No raw media is written to browser persistence. |
| Resource cleanup | Repeated start/stop and source changes release camera tracks, workers, bitmaps, and object URLs without unbounded memory growth. |
| Delivery | Reproducible dependency install, production build, TypeScript checks, focused unit/integration tests, and documented local startup. |

Use deterministic detector stubs for lifecycle and geometry scenarios, plus separate tests with the actual pinned model for detection quality. Passing mocked tests is not evidence of model accuracy.

## 7. Path to the longer-term system

### Registered friends and family

Extend the pipeline between detection and policy with face alignment/cropping, an embedding model, and matching against an explicitly enrolled local gallery. MediaPipe face detection does not establish identity. Evaluate a lightweight, appropriately licensed embedding model separately; ONNX Runtime Web is one candidate runtime if browser-based enrollment/matching remains useful. [8]

Keep policy independent of the detector: unknown, ambiguous, expired, or revoked matches continue to blur. Require a validated match before permitting a face to remain visible. Geometric track continuity must never be treated as identity proof. Tune thresholds primarily to avoid wrongly exempting an unknown face; invalidate permissions promptly when a registration is removed. Define consent, local storage protection, deletion, and revocation before implementing enrollment. Do not add an empty biometric database or placeholder enrollment UI to this PoC.

### Meta glasses

Meta's Device Access Toolkit provides camera/video capabilities through iOS and Android companion apps. Its separate glasses Web Apps platform is not evidence that an ordinary browser app can access a glasses camera or alter the glasses' native recordings. [11]

The next practical hardware experiment is a Swift or Kotlin companion app receiving frames through the toolkit, applying a native detector and blur compositor, and saving/sharing only its processed output. Reuse the processing contracts, policy rules, model evaluation, and test cases; expect to implement native capture/rendering adapters rather than reuse all browser code.

This processes data on the companion phone, after raw frames have crossed from the glasses. It therefore does not satisfy the presentation's strict goal of blurring inside the glasses before data leaves them. Achieving that goal requires a verified manufacturer-level capture/inference integration. Likewise, a companion app cannot be assumed to replace or sanitize recordings made independently by Meta's camera app. Treat those as explicit future hardware/platform gates.

### Limits of the demonstrated protection

Burning blur into exported pixels avoids shipping an unobscured layer under a visual overlay. It does not establish that identity cannot be inferred or reconstructed. Context, clothing, voice, and missed faces remain relevant, and the PoC processes raw pixels transiently in local memory. Describe the result as face blurring, with the measured detection limits, rather than guaranteed anonymity or proof that raw capture is impossible.

## 8. Primary technical references

References checked November 20, 2026. These support API capabilities; architecture choices and acceptance targets above are project recommendations.

1. [Vite guide and React/TypeScript templates](https://vite.dev/guide/).
2. [MediaPipe Face Detector: Web, native platforms, and model options](https://developers.google.com/edge/mediapipe/solutions/vision/face_detector?tab=Web).
3. [MediaPipe JavaScript FaceDetector API](https://developers.google.com/edge/api/mediapipe/js/tasks-vision.facedetector).
4. [MDN: getUserMedia and secure-context requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
5. [MDN: Canvas 2D filter behavior and compatibility](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/filter).
6. [Vitest guide](https://vitest.dev/guide/).
7. [Playwright: application web server](https://playwright.dev/docs/test-webserver).
8. [ONNX Runtime: browser inference](https://onnxruntime.ai/docs/tutorials/web/).
9. [MDN: canvas captureStream](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/captureStream).
10. [MDN: MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder).
11. [Meta Wearables FAQ: toolkit, supported platforms, and Web Apps](https://developers.meta.com/wearables/faq/).
