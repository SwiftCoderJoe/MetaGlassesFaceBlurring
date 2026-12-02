import { openCamera, cameraError, type CameraSource } from '../sources/camera';
import { WorkerFaceDetector } from '../vision/WorkerFaceDetector';
import type { Detector } from '../vision/types';
import { MaskTracker } from '../tracking/MaskTracker';
import { blurEveryone, type IdentityPolicy } from '../policies/IdentityPolicy';
import { encodePNG, renderBlurredFrame, supportsCanvasBlur } from '../rendering/BlurRenderer';

export interface CameraMetrics {
  faceCount: number;
  // Registered people left unblurred in this frame.
  visibleNames: string[];
  width: number;
  height: number;
  inferenceMs: number;
  latencyMs: number;
  fps: number;
}

interface CameraCallbacks { onFrame(metrics: CameraMetrics): void; onError(message: string): void }

export class CameraPipeline {
  private abort = new AbortController();
  private detector: Detector;
  private source?: CameraSource;
  private capture = document.createElement('canvas');
  private tracker = new MaskTracker();
  private frameId = 0;
  private callback?: number;
  private animation?: number;
  private watchdog?: ReturnType<typeof setTimeout>;
  private ready = false;
  private previousMediaTime = -1;
  private previousPresentation?: number;
  private lastFrameAt = 0;
  private dimensions = '';
  private detachTracks: (() => void)[] = [];

  constructor(private output: HTMLCanvasElement, private callbacks: CameraCallbacks,
    createDetector: () => Detector = () => new WorkerFaceDetector('VIDEO', 5000), private policy: IdentityPolicy = blurEveryone) {
    this.detector = createDetector();
    this.clear();
  }

  async start(deviceId?: string) {
    const signal = this.abort.signal;
    try {
      // Verify rendering before asking for camera access. Gaussian blur is the
      // verified fallback when native filtering is unavailable.
      supportsCanvasBlur();
      await this.detector.initialize();
      signal.throwIfAborted();
      this.source = await openCamera(signal, deviceId);
      signal.throwIfAborted();
      this.lastFrameAt = performance.now();
      for (const track of this.source.stream.getVideoTracks()) {
        const ended = () => this.fail(new Error('The camera disconnected. Reconnect it, then start again.'));
        const muted = () => this.fail(new Error('The camera stopped providing frames. Start it again when it is available.'));
        track.addEventListener('ended', ended); track.addEventListener('mute', muted);
        this.detachTracks.push(() => { track.removeEventListener('ended', ended); track.removeEventListener('mute', muted); });
      }
      this.schedule();
    } catch (error) { if (!signal.aborted) this.fail(error); }
  }

  private schedule() {
    if (this.abort.signal.aborted || !this.source) return;
    this.watchdog = setTimeout(() => this.fail(new Error('The camera stopped producing frames. Please start it again.')), 5000);
    const next = () => { clearTimeout(this.watchdog); this.callback = undefined; this.animation = undefined; void this.processFrame(); };
    const video = this.source.video;
    if (typeof video.requestVideoFrameCallback === 'function') this.callback = video.requestVideoFrameCallback(next);
    else this.animation = requestAnimationFrame(next);
  }

  private async processFrame() {
    const signal = this.abort.signal;
    if (signal.aborted || !this.source) return;
    const video = this.source.video;
    const capturedAt = performance.now();
    if (video.readyState < 2 || video.currentTime === this.previousMediaTime) {
      if (capturedAt - this.lastFrameAt > 5000) this.fail(new Error('The camera stopped producing frames. Please start it again.'));
      else this.schedule();
      return;
    }
    this.lastFrameAt = capturedAt;
    this.previousMediaTime = video.currentTime;
    const scale = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
    const width = Math.max(1, Math.round(video.videoWidth * scale)), height = Math.max(1, Math.round(video.videoHeight * scale));
    let source: ImageBitmap | undefined, transferred: ImageBitmap | undefined, rendered: HTMLCanvasElement | undefined;
    try {
      const dimensions = `${width}x${height}`;
      if (dimensions !== this.dimensions) { this.tracker.reset(); this.dimensions = dimensions; this.capture.width = width; this.capture.height = height; }
      const context = this.capture.getContext('2d');
      if (!context) throw new Error('Canvas processing is unavailable.');
      // Freeze pixels synchronously, then create independent snapshots for
      // inference and rendering. The video may advance during either await.
      context.drawImage(video, 0, 0, width, height);
      source = await createImageBitmap(this.capture);
      signal.throwIfAborted();
      transferred = await createImageBitmap(source);
      signal.throwIfAborted();
      const id = ++this.frameId;
      const result = await this.detector.detect(transferred, id, capturedAt);
      signal.throwIfAborted();
      if (result.frameId !== id) throw new Error('Face results do not match the captured frame.');
      // Decide on this frame's own pixels and detections before rendering it.
      const decisions = await this.policy.decide(source, result.faces);
      signal.throwIfAborted();
      const masks = this.tracker.update(result.faces, capturedAt);
      const blurred = masks.filter(mask => mask.current === undefined || !decisions[mask.current]?.exempt);
      rendered = renderBlurredFrame(source, blurred).canvas;
      signal.throwIfAborted();
      const output = this.output.getContext('2d');
      if (!output) throw new Error('The processed preview is unavailable.');
      // No asynchronous work between resizing and copying the completed frame.
      if (this.output.width !== width || this.output.height !== height) { this.output.width = width; this.output.height = height; }
      output.drawImage(rendered, 0, 0);
      this.ready = true;
      const presentedAt = performance.now();
      const fps = this.previousPresentation === undefined ? 0 : 1000 / (presentedAt - this.previousPresentation);
      this.previousPresentation = presentedAt;
      this.callbacks.onFrame({ faceCount: result.faces.length, visibleNames: decisions.flatMap(decision => decision.exempt && decision.name ? [decision.name] : []), width, height, inferenceMs: result.inferenceMs, latencyMs: presentedAt - capturedAt, fps });
    } catch (error) { if (!signal.aborted) this.fail(error); }
    finally { source?.close(); transferred?.close(); if (rendered) rendered.width = 0; }
    if (!signal.aborted) this.schedule();
  }

  async snapshot(): Promise<Blob> {
    this.abort.signal.throwIfAborted();
    if (!this.ready) throw new Error('Wait for a processed camera frame before taking a snapshot.');
    const copy = document.createElement('canvas');
    copy.width = this.output.width; copy.height = this.output.height;
    try {
      const context = copy.getContext('2d');
      if (!context) throw new Error('Snapshot export is unavailable.');
      context.drawImage(this.output, 0, 0);
      const blob = await encodePNG(copy);
      this.abort.signal.throwIfAborted();
      return blob;
    } finally { copy.width = 0; }
  }

  private clear() { this.ready = false; this.output.width = 0; this.output.height = 0; }
  private fail(error: unknown) {
    if (this.abort.signal.aborted) return;
    this.stop(); this.callbacks.onError(cameraError(error));
  }

  stop() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    clearTimeout(this.watchdog);
    if (this.callback !== undefined) this.source?.video.cancelVideoFrameCallback(this.callback);
    if (this.animation !== undefined) cancelAnimationFrame(this.animation);
    this.detachTracks.forEach(detach => detach()); this.detachTracks = [];
    this.source?.close(); this.source = undefined;
    this.detector.dispose(); this.tracker.reset(); this.capture.width = 0; this.clear();
  }
}
