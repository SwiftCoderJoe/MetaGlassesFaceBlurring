# Third-party notices

## MediaPipe

MediaPipe Tasks Vision 1.2.3 and the BlazeFace full-range and short-range models are provided by Google under Apache License 2.0. Copyright belongs to their respective contributors. The model cards identify Apache 2.0 licensing. A copy of the license is included at `public/licenses/MEDIAPIPE-APACHE-2.0.txt`.

- Project: https://github.com/google-ai-edge/mediapipe
- Full-range model card: https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20%28Full%20Range%29.pdf
- Short-range model card: https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20%28Short%20Range%29.pdf
- Exact model URLs and SHA-256 values: `public/models/manifest.json`.

The provided JavaScript and WASM runtime files and model weights are copied unchanged. `public/vision-worker.js` is application code using those APIs. The short-range model is included for reproducible comparisons; the application selects full-range.

## face-api and TensorFlow.js

`@vladmandic/face-api` 1.7.15 is distributed under the MIT License (`public/licenses/FACE-API-MIT.txt`). Its bundle includes TensorFlow.js (Apache License 2.0). The face recognition weights in `public/models/face-recognition/` are face-api's port of the dlib ResNet face descriptor model, which dlib released into the public domain; SHA-256 values are recorded in `public/models/manifest.json`.

## React

React and React DOM are Copyright (c) Meta Platforms, Inc. and affiliates, distributed under the MIT License. License text is included in `public/licenses/REACT-MIT.txt` and `public/licenses/REACT-DOM-MIT.txt`.

## Sample images

The Eileen Collins portrait and STS-31 crew photo are NASA imagery used as educational processing examples. Their sources, transformations, and attribution are in `tests/fixtures/README.md`. The portrait is identified as public domain by scikit-image. No NASA endorsement is implied.

Development dependencies retain their own licenses in their packages and are installed using the pinned npm lockfile.
