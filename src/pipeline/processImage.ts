import { decodeImage } from '../sources/image';
import { WorkerFaceDetector } from '../vision/WorkerFaceDetector';
import { blurAllPolicy } from '../policies/BlurAllPolicy';
import { renderBlurred } from '../rendering/BlurRenderer';
import type { Detector } from '../vision/types';

export interface ImageResult { blob: Blob; renderer: 'canvas' | 'gaussian'; faceCount: number; width: number; height: number; inferenceMs: number; totalMs: number }
export async function processImage(file: File, signal: AbortSignal, strength = 1, createDetector: () => Detector = () => new WorkerFaceDetector()): Promise<ImageResult> {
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
    const rendered = await renderBlurred(source, blurAllPolicy.select(result.faces), strength);
    signal.throwIfAborted();
    return { ...rendered, faceCount: result.faces.length, width: source.width, height: source.height, inferenceMs: result.inferenceMs, totalMs: performance.now() - start };
  } finally {
    signal.removeEventListener('abort', cancel);
    source?.close(); transferred?.close(); detector?.dispose();
  }
}
