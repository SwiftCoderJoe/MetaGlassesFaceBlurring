# Bystander face blurring for smart glasses

**17-200 Ethics & Policy Issues in Computing: final project prototype**

Smart glasses such as Meta's Ray-Ban glasses can record the people around the wearer without their knowledge. Those bystanders never agreed to be filmed, shared online, or used as AI training data. This web app is a prototype of a fix we propose: **blur every face in the camera feed on the device itself, before the video is saved or shared**, so bystanders are protected by default. The wearer can register friends and family so they stay visible, but **only after that person gives consent** through their own link. They can revoke that consent later without asking the wearer. A laptop webcam stands in for the glasses' camera. All face detection and recognition runs locally in the browser, and no video or face data leaves the computer.

## Prerequisites

| Requirement | Details |
| --- | --- |
| Operating system | macOS, Windows, or Linux. Verified on Linux. |
| Browser | A current desktop **Google Chrome** (recommended) or Microsoft Edge. Firefox and Safari are not supported or tested. |
| Node.js | **22.12 or newer** with npm. Check with `node -v`. Download from <https://nodejs.org/> (the LTS version is fine). |
| Webcam | A built-in or USB webcam. |
| Internet | Only for the install step. `npm ci` downloads about 200 MB of packages. The app runs offline afterwards. |
| Git | To clone the repository. |

## Install and run

```sh
git clone https://github.com/SwiftCoderJoe/MetaGlassesFaceBlurring.git
cd MetaGlassesFaceBlurring
npm ci
npm run dev
```

`npm ci` installs the exact versions recorded in `package-lock.json`. It then runs a setup step that copies the face-detection runtime into `public/` and checks the bundled model files. It should finish with `Pinned model checksums verified; matching MediaPipe runtime copied.`

`npm run dev` starts the app and prints a URL. Open **<http://127.0.0.1:5173>** in Chrome. If port 5173 is busy, Vite picks another port, so use whichever URL it prints. Leave this terminal running while you use the app. Press `Ctrl+C` to stop it.

> Open the app at `127.0.0.1` or `localhost`, exactly as printed. Browsers allow webcam access only on `localhost` or HTTPS pages, so a LAN address such as `192.168.x.x` will not work.

## Demo walkthrough

The demo takes about five minutes. A second person, or a photo of someone else on your phone, makes step 4 more convincing.

### 1. Everyone is blurred by default
1. The app opens on the **Live camera** tab. Click **Start camera**.
2. When Chrome asks for camera permission, click **Allow**.
3. The **Processed preview** shows your webcam with **your face blurred**, because no one is registered yet. The status line shows the number of faces detected, the frame rate, and the processing time per frame.
4. Optional: hold up a phone showing a photo of another person. Their face is blurred too.

Only the processed frames are ever shown. The raw camera image is never displayed.

### 2. Register a face
1. Open the **Registered people** tab. The camera stops when you switch tabs.
2. Type a **Name**, for example your own.
3. Add face samples. Each sample must contain exactly one face, and three samples are recommended.
   - Click **Use camera**, face the webcam, and click **Capture sample** three times, turning your head slightly between captures. Click **Stop camera** when done.
   - Alternatively, click **Add photos** and choose photos that each show only this person's face.
   - If a sample shows several people, it is rejected with "More than one face".
4. Click **Request consent**. The person appears in the list as **Waiting for approval**, with a consent link.

At this point they are **still blurred**. Registration alone exempts no one.

### 3. Give consent (as the registered person)
In real life the person would receive this link on their own device. In this demo there are no accounts, so you play both roles.

1. Click **Copy** next to the consent link, then paste it into a **new browser tab**.
2. The consent page explains the request. Click **Approve: don't blur my face**.
3. The page shows **Active** and saves a private revocation link in this browser.
4. Back in the app tab, the person changes to **Approved** within about 5 seconds, because the app checks the registration service every 5 seconds.

### 4. The registered face stays visible
1. Go back to **Live camera** and click **Start camera**.
2. **Your face is now unblurred**, and the status line shows `visible: <name>`.
3. Anyone else who appears, or a photo of someone else on your phone, **is still blurred**.
4. Optional: click **Take snapshot**, then **Download PNG**. This saves the processed frame, with blur applied, as an image file.

### 5. Revoke consent, or remove the person
- **The registered person revokes:** on the consent tab, click **Revoke my registration**. Within about 5 seconds the app deletes that person's face data and blurs them again. The **Registered people** tab shows a message saying their registration ended. The wearer is not involved at any point.
- **The wearer removes someone:** on the **Registered people** tab, click **Remove** next to a person.
- **Declining:** if the person clicks **Decline** on the consent page instead of approving, the registration is deleted and they stay blurred.

### What the app demonstrates
- **Privacy by default:** every detected face is blurred unless an approved registration matches it confidently.
- **Consent before exemption:** a pending, declined, expired (over 24 hours old) or revoked registration never exempts anyone.
- **Independent revocation:** the registered person can withdraw from their own page without the wearer's help.
- **Data minimization:** names and face descriptors stay in the wearer's browser (IndexedDB). The simulated platform service stores only a random ID, the status, timestamps, and hashes of the secret links, in `.data/registrations.json`.
- **Fail closed:** if the app cannot reach the registration service for 60 seconds, it exempts nobody and blurs everyone until it reconnects. Faces that fail recognition, are too small, or exceed 4 per frame stay blurred.

## Sample data

**This repository intentionally contains no photos of people**, and the demo needs none, since it uses your own webcam. To show that unknown faces stay blurred while a registered face stays visible, use a second person who agrees to take part, or a photo on your phone.

The automated browser tests that exercise the real face models take optional local photos instead. See [tests/fixtures/README.md](tests/fixtures/README.md).

## Running the tests (optional)

```sh
npm test            # unit tests (Vitest), about 1 second
npm run build       # type-check and production build
npm run test:e2e    # browser tests (Playwright); needs Google Chrome installed
```

The browser tests use a simulated canvas "camera", so they never open your webcam. Without local face photos in `tests/fixtures/faces/`, **5 of the 14 browser tests are reported as skipped**. This is expected. Stop `npm run dev` first or leave it running; the tests reuse a server already running on port 5173. The registration tests write to `.data/registrations.json`.

## Known limitations

- **It's a prototype on a laptop, not glasses.** Real glasses would need to do this processing in the device's own capture pipeline.
- **Detection can miss faces**, especially small, distant, turned-away, partly covered, or poorly lit faces. A missed face is not blurred.
- **Blur is not full anonymity.** Clothing, voice, location, and context can still identify someone.
- **Recognition accuracy has not been measured** across many people, skin tones, lighting conditions, or angles. The match threshold is deliberately strict (a distance of 0.45 instead of the usual 0.6), so a registered person may sometimes stay blurred. We chose that over accidentally exposing a stranger.
- **The consent step is simulated.** There are no accounts, so anyone holding the link can approve it, including the wearer. A real platform would send the link to the person's verified account.
- **The face data stored in the browser is not encrypted.**
- **The registration service only runs with `npm run dev` or `npm run preview`.** A static build alone (`dist/`) cannot register people.
- The live camera is scaled to at most 1280 × 720 and runs face detection on the CPU, so frame rates depend on your computer.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Camera access was denied" | Click the camera icon or the site-settings icon in Chrome's address bar, allow the camera, and click **Start camera** again. On macOS, also check **System Settings → Privacy & Security → Camera** and allow Chrome. On Windows, check **Settings → Privacy & security → Camera**. |
| "Camera capture requires localhost or HTTPS…" | Open the app at `http://127.0.0.1:5173` or `http://localhost:5173`, not a network IP address, and use Chrome or Edge. |
| Camera doesn't start or shows nothing | Close other apps using the webcam (Zoom, Teams, FaceTime). If you have several cameras, pick one from the **Camera** dropdown. |
| A face isn't detected or blurred | Improve the lighting, face the camera, and move closer. Small or distant faces are often missed. |
| A registered person is still blurred | Check that they show **Approved**, not *Waiting for approval*, on the **Registered people** tab. Keep the `npm run dev` terminal running, because without the service the app blurs everyone. Face the camera in good light, or remove the person and register again with more samples. |
| `npm ci` fails | Check `node -v` is 22.12 or newer. If the error mentions a checksum or a download, check your internet connection and run `npm ci` again. |
| Start over with no registrations | Remove each person in the app. To reset everything, stop the server, delete the `.data/` folder, and clear this site's data in Chrome (**Site settings → Delete data**). |

## How it works

| Location | Responsibility |
| --- | --- |
| `src/app/` | The two tabs (**Live camera**, **Registered people**) and the app shell |
| `src/pipeline/CameraPipeline.ts` | Captures frames (one at a time), runs detection and identity checks, and draws the blurred result |
| `public/vision-worker.js`, `src/vision/` | Face detection with Google's MediaPipe BlazeFace model, in a Web Worker |
| `src/identity/`, `src/policies/IdentityPolicy.ts` | Face descriptors (face-api's dlib ResNet model), matching, and the on-device registry that syncs registration status |
| `src/tracking/MaskTracker.ts` | Keeps a face blurred for 150 ms if detection briefly misses it, to reduce flicker |
| `src/rendering/` | Padded blur regions, with a Gaussian fallback when the browser's canvas blur is unavailable |
| `src/consent/`, `consent.html` | The registered person's approve / decline / revoke page |
| `server/` | The simulated registration service, served by the Vite dev/preview server at `/api/registrations` |
| `scripts/prepare-assets.mjs` | Runs after `npm ci`. Copies the MediaPipe runtime and verifies the model checksums. |

Faces are detected at a 0.52 confidence threshold, and each blur box is expanded by 35% on every side. Models are served from the app itself; there are no API keys, accounts, external fonts or telemetry. The model sources and licenses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `public/models/manifest.json`. Internal development notes are in [docs/](docs/). They are historical and may describe features that have since been removed.

## Team

- Saransh Agrawal
- Samriddhi Bhardwaj
- Joe Cardenas
- Karen Wu
