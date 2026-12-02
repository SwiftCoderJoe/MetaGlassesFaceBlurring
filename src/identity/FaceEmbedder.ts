import type { Face } from '../vision/types';
import { assertEmbedding } from './matching';

export interface Embedder { embed(source: CanvasImageSource & { width: number; height: number }, face: Face): Promise<Float32Array> }

const CHIP_SIZE = 150;

// Eye angle in source pixels, using the two eye keypoints ordered left to right
// in the image so a swapped keypoint order can never turn a face upside down.
export function eyeAngle(face: Face, width: number, height: number): number {
  const eyes = face.keypoints?.slice(0, 2);
  if (!eyes || eyes.length < 2) return 0;
  const [left, right] = [...eyes].sort((a, b) => a.x - b.x);
  const angle = Math.atan2((right.y - left.y) * height, (right.x - left.x) * width);
  return Math.max(-Math.PI / 4, Math.min(Math.PI / 4, angle));
}

// A square, upright crop around the detected face, as expected by the
// recognition network. Raw face pixels exist only in this short-lived canvas.
export function alignedFaceChip(source: CanvasImageSource & { width: number; height: number }, face: Face, size = CHIP_SIZE): HTMLCanvasElement {
  const { width, height } = source;
  const cx = (face.box.x + face.box.width / 2) * width, cy = (face.box.y + face.box.height / 2) * height;
  const side = Math.max(face.box.width * width, face.box.height * height) * 1.25;
  const chip = document.createElement('canvas');
  chip.width = size; chip.height = size;
  const context = chip.getContext('2d');
  if (!context) throw new Error('Canvas processing is not supported by this browser.');
  context.fillStyle = 'black'; context.fillRect(0, 0, size, size);
  context.translate(size / 2, size / 2);
  context.rotate(-eyeAngle(face, width, height));
  context.scale(size / side, size / side);
  context.drawImage(source, -cx, -cy);
  return chip;
}

type FaceApi = typeof import('@vladmandic/face-api');

// Lazily loads TensorFlow.js and the recognition weights from this app's
// origin. Nothing is downloaded until someone registers a face.
export class FaceApiEmbedder implements Embedder {
  private loading?: Promise<FaceApi>;

  load(): Promise<FaceApi> {
    this.loading ??= (async () => {
      const faceapi = await import('@vladmandic/face-api');
      // face-api bundles the full TensorFlow.js namespace, but its type declarations omit these.
      const tf = faceapi.tf as unknown as { setBackend(name: string): Promise<boolean>; ready(): Promise<void> };
      if (!(await tf.setBackend('webgl').catch(() => false))) await tf.setBackend('cpu');
      await tf.ready();
      await faceapi.nets.faceRecognitionNet.loadFromUri(new URL(`${import.meta.env.BASE_URL}models/face-recognition`, location.href).href);
      return faceapi;
    })();
    // Allow a later retry after a failed load.
    this.loading.catch(() => { this.loading = undefined; });
    return this.loading;
  }

  async embed(source: CanvasImageSource & { width: number; height: number }, face: Face): Promise<Float32Array> {
    const faceapi = await this.load();
    const chip = alignedFaceChip(source, face);
    try {
      const result = await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(chip);
      const descriptor = Array.isArray(result) ? result[0] : result;
      assertEmbedding(descriptor);
      return descriptor;
    } finally { chip.width = 0; }
  }
}

export const sharedEmbedder = new FaceApiEmbedder();
