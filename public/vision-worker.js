/* Classic worker: MediaPipe's WASM loader uses importScripts. No DOM or network inference. */
let detector;
let mode;
let busy = false;
let lastTimestamp = -1;

function intersectionOverUnion(a, b) {
  const overlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return overlap / (a.width * a.height + b.width * b.height - overlap);
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  if (busy) {
    data.bitmap?.close();
    self.postMessage({ id, type: 'error', message: 'The detector is already processing an image.' });
    return;
  }
  busy = true;
  try {
    if (type === 'init') {
      if (!self.Vision) importScripts(new URL('./vendor/vision_bundle.js', self.location.href).href);
      const files = await Vision.FilesetResolver.forVisionTasks(new URL('./wasm', self.location.href).href);
      mode = data.mode ?? 'IMAGE';
      lastTimestamp = -1;
      detector?.close();
      const started = performance.now();
      detector = await Vision.FaceDetector.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: new URL(`./models/blaze_face_${data.model ?? 'full'}_range.tflite`, self.location.href).href,
          delegate: data.delegate ?? 'CPU',
        },
        runningMode: mode,
        minDetectionConfidence: 0.46,
        minSuppressionThreshold: 0.3,
      });
      self.postMessage({ id, type: 'ready', initMs: performance.now() - started });
    } else if (type === 'detect') {
      if (!detector) throw new Error('The face detector is not ready.');
      const { bitmap } = data;
      const started = performance.now();
      const candidates = [];
      const detect = (image, offsetX = 0, offsetY = 0) => {
        lastTimestamp = Math.max(lastTimestamp + 1, data.timestamp ?? 0);
        const result = mode === 'VIDEO' ? detector.detectForVideo(image, lastTimestamp) : detector.detect(image);
        for (const face of result.detections) {
        const box = face.boundingBox;
        if (!box || ![box.originX, box.originY, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
          throw new Error('The detector returned an invalid face region.');
        }
        candidates.push({
          box: { x: (offsetX + box.originX) / bitmap.width, y: (offsetY + box.originY) / bitmap.height, width: box.width / bitmap.width, height: box.height / bitmap.height },
          confidence: face.categories[0]?.score ?? 0,
          // MediaPipe keypoints are normalized to the image passed to the model (possibly a crop).
          keypoints: (face.keypoints ?? []).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)).map(point => ({
            x: (offsetX + point.x * image.width) / bitmap.width, y: (offsetY + point.y * image.height) / bitmap.height,
          })),
        });
        }
      };
      detect(bitmap);
      // Photo-only recall aid for small faces in wide/tall images. A live frame
      // must remain one full-frame VIDEO inference: feeding shifted crops as
      // subsequent video frames introduces extra candidates and crop-coordinate
      // offsets into the live result. Retention cannot correct those candidates.
      if (mode === 'IMAGE' && Math.max(bitmap.width, bitmap.height) / Math.min(bitmap.width, bitmap.height) >= 1.65) {
        const horizontal = bitmap.width > bitmap.height;
        const cropWidth = horizontal ? Math.ceil(bitmap.width * 0.65) : bitmap.width;
        const cropHeight = horizontal ? bitmap.height : Math.ceil(bitmap.height * 0.65);
        for (const [x, y] of [[0, 0], [bitmap.width - cropWidth, bitmap.height - cropHeight]]) {
          const crop = await createImageBitmap(bitmap, x, y, cropWidth, cropHeight);
          try { detect(crop, x, y); } finally { crop.close(); }
        }
      }
      const faces = [];
      for (const face of candidates.sort((a, b) => b.confidence - a.confidence)) {
        const existing = faces.find(existing => intersectionOverUnion(face.box, existing.box) > 0.3);
        if (!existing) faces.push(face);
        else {
          // Keep the union of duplicate regions instead of shrinking to the highest score.
          const x = Math.min(existing.box.x, face.box.x), y = Math.min(existing.box.y, face.box.y);
          const right = Math.max(existing.box.x + existing.box.width, face.box.x + face.box.width);
          const bottom = Math.max(existing.box.y + existing.box.height, face.box.y + face.box.height);
          existing.box = { x, y, width: right - x, height: bottom - y };
        }
      }
      self.postMessage({ id, frameId: data.frameId, type: 'result', faces, inferenceMs: performance.now() - started });
    } else {
      throw new Error('Unknown detector request.');
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', message: error instanceof Error ? error.message : 'Face detection failed.' });
  } finally {
    data.bitmap?.close();
    busy = false;
  }
};
