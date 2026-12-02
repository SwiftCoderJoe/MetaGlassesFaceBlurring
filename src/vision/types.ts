export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }
// Keypoints are normalized source coordinates. MediaPipe order: eyes, nose tip, mouth, ear tragions.
export interface Face { box: Box; confidence: number; keypoints?: Point[] }
export interface Detection { frameId: number; faces: Face[]; inferenceMs: number }
export type WorkerResponse =
  | ({ id: number; type: 'result' } & Detection)
  | { id: number; type: 'ready'; initMs: number }
  | { id: number; type: 'error'; message: string };
export interface Detector {
  initialize(): Promise<void>;
  detect(bitmap: ImageBitmap, frameId: number, timestamp?: number): Promise<Detection>;
  dispose(): void;
}

export function assertBox(box: Box): void {
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0 ||
      box.x >= 1 || box.y >= 1 || box.x + box.width <= 0 || box.y + box.height <= 0) {
    throw new Error('An invalid face region was returned. Please try another image.');
  }
}
