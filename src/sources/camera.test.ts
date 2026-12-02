import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boundedCameraSize, cameraError, openCamera } from './camera';

class FakeVideo extends EventTarget {
  muted = false;
  playsInline = false;
  srcObject: unknown = null;
  videoWidth = 640;
  videoHeight = 480;
  pause = vi.fn();
  play = vi.fn(async () => { this.dispatchEvent(new Event('loadeddata')); });
}

describe('camera acquisition and release', () => {
  let video: FakeVideo;
  let getUserMedia: ReturnType<typeof vi.fn>;
  let stop: ReturnType<typeof vi.fn>;
  let stream: MediaStream;
  beforeEach(() => {
    video = new FakeVideo(); stop = vi.fn();
    stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
    getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('document', { createElement: () => video });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('requests video only and releases a selected camera', async () => {
    const controller = new AbortController();
    const source = await openCamera(controller.signal, 'camera-b');
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false, video: expect.objectContaining({ deviceId: { exact: 'camera-b' } }) }));
    expect(video.srcObject).toBe(stream); expect(video.muted).toBe(true); expect(video.playsInline).toBe(true);
    source.close(); expect(stop).toHaveBeenCalled(); expect(video.srcObject).toBeNull();
  });
  it('releases a late permission grant after cancellation', async () => {
    let grant!: (value: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise<MediaStream>(resolve => { grant = resolve; }));
    const controller = new AbortController(); const opening = openCamera(controller.signal);
    const assertion = expect(opening).rejects.toThrow();
    controller.abort(); await assertion;
    grant(stream); await Promise.resolve(); await Promise.resolve();
    expect(stop).toHaveBeenCalled(); expect(video.srcObject).toBeNull();
  });
  it('stops an acquired stream when video playback fails', async () => {
    video.play.mockRejectedValue(new Error('Playback failed'));
    await expect(openCamera(new AbortController().signal)).rejects.toThrow('Playback failed');
    expect(stop).toHaveBeenCalled(); expect(video.srcObject).toBeNull();
  });
  it('cancels a camera waiting for its first frame', async () => {
    video.play.mockResolvedValue(undefined);
    const controller = new AbortController(); const opening = openCamera(controller.signal);
    const assertion = expect(opening).rejects.toThrow();
    await Promise.resolve(); await Promise.resolve(); controller.abort(); await assertion;
    expect(stop).toHaveBeenCalled(); expect(video.srcObject).toBeNull();
  });
  it('times out a camera that never supplies a frame', async () => {
    vi.useFakeTimers(); video.play.mockResolvedValue(undefined);
    const opening = openCamera(new AbortController().signal);
    const assertion = expect(opening).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(15001); await assertion; expect(stop).toHaveBeenCalled();
  });
  it('explains denied, missing, busy, and insecure cameras', async () => {
    expect(cameraError(new DOMException('', 'NotAllowedError'))).toContain('denied');
    expect(cameraError(new DOMException('', 'NotFoundError'))).toContain('No camera');
    expect(cameraError(new DOMException('', 'NotReadableError'))).toContain('other apps');
    vi.stubGlobal('isSecureContext', false);
    await expect(openCamera(new AbortController().signal)).rejects.toThrow('HTTPS');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
  it('bounds camera capture dimensions to 1280x720 without upscaling', () => {
    expect(boundedCameraSize(640, 480)).toEqual({ width: 640, height: 480 });
    expect(boundedCameraSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(boundedCameraSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(boundedCameraSize(1080, 1920)).toEqual({ width: 405, height: 720 });
  });
});
