import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Detection, Detector } from '../vision/types';

const mocks = vi.hoisted(() => ({ openCamera: vi.fn(), render: vi.fn(), encode: vi.fn() }));
vi.mock('../sources/camera', async importOriginal => {
  const actual = await importOriginal<typeof import('../sources/camera')>();
  return { ...actual, openCamera: mocks.openCamera, cameraError: (error: Error) => error.message };
});
vi.mock('../rendering/BlurRenderer', () => ({ renderBlurredFrame: mocks.render, encodePNG: mocks.encode, supportsCanvasBlur: () => true }));
import { CameraPipeline, type CameraMetrics } from './CameraPipeline';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

describe('camera frame lifecycle', () => {
  let nextFrame: (() => void) | undefined;
  let video: { videoWidth: number; videoHeight: number; currentTime: number; readyState: number; requestVideoFrameCallback: ReturnType<typeof vi.fn>; cancelVideoFrameCallback: ReturnType<typeof vi.fn> };
  let source: { video: typeof video; stream: { getVideoTracks(): EventTarget[] }; close: ReturnType<typeof vi.fn> };
  let output: HTMLCanvasElement;
  let draw: ReturnType<typeof vi.fn>;
  let detector: Detector;
  let onFrame: Mock<(metrics: CameraMetrics) => void>, onError: Mock<(message: string) => void>;
  let active: CameraPipeline;
  let bitmaps: { close: ReturnType<typeof vi.fn>; width: number; height: number }[];
  let track: EventTarget;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.openCamera.mockReset(); mocks.render.mockReset(); mocks.encode.mockReset();
    nextFrame = undefined; bitmaps = []; track = new EventTarget();
    draw = vi.fn();
    const makeCanvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }) });
    vi.stubGlobal('document', { createElement: () => makeCanvas() });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      const bitmap = { close: vi.fn(), width: 1280, height: 720 }; bitmaps.push(bitmap); return bitmap;
    }));
    video = { videoWidth: 1920, videoHeight: 1080, currentTime: 1, readyState: 4,
      requestVideoFrameCallback: vi.fn(callback => { nextFrame = callback; return 7; }), cancelVideoFrameCallback: vi.fn() };
    source = { video, stream: { getVideoTracks: () => [track] }, close: vi.fn() };
    mocks.openCamera.mockResolvedValue(source);
    mocks.render.mockImplementation(() => ({ canvas: makeCanvas(), renderer: 'canvas' }));
    mocks.encode.mockResolvedValue(new Blob(['processed']));
    output = { width: 0, height: 0, getContext: () => ({ drawImage: draw }) } as unknown as HTMLCanvasElement;
    detector = { initialize: vi.fn().mockResolvedValue(undefined), detect: vi.fn().mockImplementation(async (_bitmap, frameId) => ({ frameId, faces: [{ box: { x: 0.2, y: 0.2, width: 0.2, height: 0.2 }, confidence: 1 }], inferenceMs: 10 })), dispose: vi.fn() };
    onFrame = vi.fn(); onError = vi.fn();
    active = new CameraPipeline(output, { onFrame, onError }, () => detector);
  });
  afterEach(() => { active.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('publishes only a completed matching frame and bounds capture dimensions', async () => {
    const pending = deferred<Detection>();
    vi.mocked(detector.detect).mockReturnValue(pending.promise);
    await active.start(); nextFrame!(); await flush();
    expect(draw).not.toHaveBeenCalled(); expect(onFrame).not.toHaveBeenCalled();
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(1);
    pending.resolve({ frameId: 1, faces: [], inferenceMs: 2 }); await flush();
    expect(mocks.render.mock.calls[0][0]).toBe(bitmaps[0]);
    expect(vi.mocked(detector.detect).mock.calls[0][0]).toBe(bitmaps[1]);
    expect(draw).toHaveBeenCalledWith(mocks.render.mock.results[0].value.canvas, 0, 0);
    expect(onFrame).toHaveBeenCalledWith(expect.objectContaining({ width: 1280, height: 720, faceCount: 0 }));
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(2);
    for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalled();
  });
  it('stopping during inference prevents late publication and releases resources', async () => {
    const pending = deferred<Detection>(); vi.mocked(detector.detect).mockReturnValue(pending.promise);
    await active.start(); nextFrame!(); await flush(); active.stop();
    pending.resolve({ frameId: 1, faces: [], inferenceMs: 2 }); await flush();
    expect(draw).not.toHaveBeenCalled(); expect(onFrame).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
    expect(source.close).toHaveBeenCalled(); expect(detector.dispose).toHaveBeenCalled(); expect(output.width).toBe(0);
    for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalled();
  });
  it('rejects mismatched frame IDs and clears a previous processed preview', async () => {
    await active.start(); nextFrame!(); await flush(); expect(draw).toHaveBeenCalledTimes(1);
    vi.mocked(detector.detect).mockResolvedValue({ frameId: 900, faces: [], inferenceMs: 2 });
    video.currentTime = 2; nextFrame!(); await flush();
    expect(draw).toHaveBeenCalledTimes(1); expect(onError).toHaveBeenCalledWith(expect.stringContaining('do not match'));
    expect(output.width).toBe(0); await expect(active.snapshot()).rejects.toThrow();
  });
  it('retains a previous face mask during a brief detector miss', async () => {
    await active.start(); nextFrame!(); await flush();
    vi.mocked(detector.detect).mockResolvedValue({ frameId: 2, faces: [], inferenceMs: 2 });
    video.currentTime = 2; nextFrame!(); await flush();
    expect(mocks.render.mock.calls[1][1]).toHaveLength(1);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ faceCount: 0 }));
  });
  it('stops and clears output on disconnect', async () => {
    await active.start(); nextFrame!(); await flush();
    track.dispatchEvent(new Event('ended'));
    expect(output.width).toBe(0); expect(source.close).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('disconnected'));
  });
  it('clears output and stops tracks when rendering fails', async () => {
    mocks.render.mockImplementation(() => { throw new Error('Invalid face geometry'); });
    await active.start(); nextFrame!(); await flush();
    expect(draw).not.toHaveBeenCalled(); expect(output.width).toBe(0); expect(source.close).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith('Invalid face geometry');
  });
  it('clears old masks when source dimensions change', async () => {
    await active.start(); nextFrame!(); await flush();
    video.videoWidth = 640; video.videoHeight = 480; video.currentTime = 2;
    vi.mocked(detector.detect).mockResolvedValue({ frameId: 2, faces: [], inferenceMs: 2 });
    nextFrame!(); await flush();
    expect(mocks.render.mock.calls[1][1]).toEqual([]);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ width: 640, height: 480 }));
  });
  it('times out when no camera callback arrives', async () => {
    await active.start(); await vi.advanceTimersByTimeAsync(5001);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('stopped producing frames'));
    expect(source.close).toHaveBeenCalled(); expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  });
  it('rejects export before processing and cancels an in-flight snapshot on stop', async () => {
    await expect(active.snapshot()).rejects.toThrow('Wait for a processed');
    await active.start(); nextFrame!(); await flush();
    const pending = deferred<Blob>(); mocks.encode.mockReturnValue(pending.promise);
    const snapshot = active.snapshot(); const assertion = expect(snapshot).rejects.toThrow();
    active.stop(); pending.resolve(new Blob(['processed'])); await assertion;
  });
  it('never requests camera access after cancellation during model startup', async () => {
    const pending = deferred<void>(); vi.mocked(detector.initialize).mockReturnValue(pending.promise);
    const starting = active.start(); active.stop(); pending.resolve(); await starting;
    expect(mocks.openCamera).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
  });
});
