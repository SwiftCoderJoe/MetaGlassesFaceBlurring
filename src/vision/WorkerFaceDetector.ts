import type { Detection, Detector, WorkerResponse } from './types';
import { assertBox } from './types';

export class WorkerFaceDetector implements Detector {
  private worker: Worker;
  private sequence = 0;
  private pending?: { id: number; resolve: (value: WorkerResponse) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
  private disposed = false;

  constructor(private mode: 'IMAGE' | 'VIDEO' = 'IMAGE', private detectionTimeoutMs = 30000) {
    if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') throw new Error('Use a current version of Chrome or Edge to process images.');
    this.worker = new Worker(new URL(`${import.meta.env.BASE_URL}vision-worker.js`, location.href));
    this.worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (!this.pending || data.id !== this.pending.id) return;
      const pending = this.pending;
      this.pending = undefined;
      clearTimeout(pending.timer);
      data.type === 'error' ? pending.reject(new Error(data.message)) : pending.resolve(data);
    };
    this.worker.onerror = () => this.fail(new Error('The face detector stopped unexpectedly. Please try again.'));
    this.worker.onmessageerror = () => this.fail(new Error('The face detector could not read this image.'));
  }

  private fail(error: Error) {
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = undefined; }
    this.disposed = true;
    this.worker.terminate();
  }

  private request(data: Record<string, unknown>, transfer: Transferable[] = [], timeoutMs = 30000): Promise<WorkerResponse> {
    if (this.disposed) return Promise.reject(new Error('Processing was cancelled.'));
    if (this.pending) return Promise.reject(new Error('The detector is busy.'));
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => this.fail(new Error('Face detection timed out. Please try again.')), timeoutMs);
      this.pending = { id, resolve, reject, timer };
      try { this.worker.postMessage({ ...data, id }, transfer); }
      catch { this.fail(new Error('Your browser could not send this image to the detector.')); }
    });
  }

  async initialize() {
    const result = await this.request({ type: 'init', model: 'full', delegate: 'CPU', mode: this.mode });
    if (result.type !== 'ready') throw new Error('The face detector could not initialize.');
  }

  async detect(bitmap: ImageBitmap, frameId: number, timestamp = 0): Promise<Detection> {
    const result = await this.request({ type: 'detect', bitmap, frameId, timestamp }, [bitmap], this.detectionTimeoutMs);
    if (result.type !== 'result' || result.frameId !== frameId || !Array.isArray(result.faces)) {
      throw new Error('Face results do not match the selected image.');
    }
    for (const face of result.faces) {
      assertBox(face.box);
      if (!Number.isFinite(face.confidence) || face.confidence < 0 || face.confidence > 1) throw new Error('Invalid detection confidence.');
      if (face.keypoints !== undefined && (!Array.isArray(face.keypoints) || !face.keypoints.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)))) throw new Error('Invalid face keypoints.');
    }
    if (!Number.isFinite(result.inferenceMs) || result.inferenceMs < 0) throw new Error('Invalid detection timing.');
    return result;
  }

  dispose() { this.fail(new DOMException('Processing was cancelled.', 'AbortError')); }
}
