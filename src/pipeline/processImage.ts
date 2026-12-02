import { decodeImage } from '../sources/image';
import { WorkerFaceDetector } from '../vision/WorkerFaceDetector';
import { blurEveryone, type IdentityPolicy } from '../policies/IdentityPolicy';
import { renderBlurred } from '../rendering/BlurRenderer';
import type { Detector } from '../vision/types';

export interface ImageResult { blob: Blob; renderer: 'canvas' | 'gaussian'; faceCount: number; blurredCount: number; visibleNames: string[]; width: number; height: number; inferenceMs: number; totalMs: number }
export async function processImage(file: File, signal: AbortSignal, strength = 1, createDetector: () => Detector = () => new WorkerFaceDetector(), policy: IdentityPolicy = blurEveryone): Promise<ImageResult> {
  const start = performance.now();
  let source: ImageBitmap | undefined;
  let transferred: ImageBitmap | undefined;
  let detector: Detector | undefined;
  const cancel = () => detector?.dispose();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    source = await decodeImage(file);
    signal.throwIfAborted();
    detector = createDetector();
    await detector.initialize();
    signal.throwIfAborted();
    transferred = await createImageBitmap(source);
    signal.throwIfAborted();
    const result = await detector.detect(transferred, 1);
    signal.throwIfAborted();
    const decisions = await policy.decide(source, result.faces);
    signal.throwIfAborted();
    const blurred = result.faces.filter((_, index) => !decisions[index]?.exempt);
    const rendered = await renderBlurred(source, blurred, strength);
    signal.throwIfAborted();
    const visibleNames = decisions.flatMap(decision => decision.exempt && decision.name ? [decision.name] : []);
    return { ...rendered, faceCount: result.faces.length, blurredCount: blurred.length, visibleNames, width: source.width, height: source.height, inferenceMs: result.inferenceMs, totalMs: performance.now() - start };
  } finally {
    signal.removeEventListener('abort', cancel);
    source?.close(); transferred?.close(); detector?.dispose();
  }
}
