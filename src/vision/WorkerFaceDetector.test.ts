import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkerFaceDetector } from './WorkerFaceDetector';

class FakeWorker {
  static instance: FakeWorker;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  messages: Record<string, unknown>[] = [];
  terminate = vi.fn();
  constructor() { FakeWorker.instance = this; }
  postMessage(data: Record<string, unknown>) { this.messages.push(data); }
  reply(data: Record<string, unknown>) { this.onmessage?.({ data }); }
}

describe('camera worker protocol', () => {
  let detector: WorkerFaceDetector;
  const bitmap = {} as ImageBitmap;
  beforeEach(() => {
    vi.useFakeTimers(); vi.stubGlobal('Worker', FakeWorker); vi.stubGlobal('createImageBitmap', vi.fn());
    vi.stubGlobal('location', { href: 'http://localhost/' });
    detector = new WorkerFaceDetector('VIDEO', 100);
  });
  afterEach(() => { detector.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  async function initialize() {
    const ready = detector.initialize();
    expect(FakeWorker.instance.messages[0]).toMatchObject({ type: 'init', mode: 'VIDEO', delegate: 'CPU' });
    FakeWorker.instance.reply({ id: 1, type: 'ready', initMs: 1 }); await ready;
  }
  it('sends frame identity and timestamp and ignores stale request replies', async () => {
    await initialize(); const pending = detector.detect(bitmap, 10, 500);
    expect(FakeWorker.instance.messages[1]).toMatchObject({ type: 'detect', frameId: 10, timestamp: 500 });
    FakeWorker.instance.reply({ id: 1, type: 'result', frameId: 1, faces: [], inferenceMs: 1 });
    FakeWorker.instance.reply({ id: 2, type: 'result', frameId: 10, faces: [], inferenceMs: 1 });
    await expect(pending).resolves.toMatchObject({ frameId: 10 });
  });
  it('rejects a result for another frame', async () => {
    await initialize(); const pending = detector.detect(bitmap, 1);
    FakeWorker.instance.reply({ id: 2, type: 'result', frameId: 2, faces: [], inferenceMs: 1 });
    await expect(pending).rejects.toThrow('do not match');
  });
  it('rejects invalid geometry before rendering', async () => {
    await initialize(); const pending = detector.detect(bitmap, 1);
    FakeWorker.instance.reply({ id: 2, type: 'result', frameId: 1, faces: [{ box: { x: NaN, y: 0, width: 0.2, height: 0.2 }, confidence: 1 }], inferenceMs: 1 });
    await expect(pending).rejects.toThrow('invalid face region');
  });
  it('terminates on inference timeout and rejects subsequent work', async () => {
    await initialize(); const pending = detector.detect(bitmap, 1);
    const assertion = expect(pending).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(101); await assertion;
    expect(FakeWorker.instance.terminate).toHaveBeenCalled();
    await expect(detector.detect(bitmap, 2)).rejects.toThrow('cancelled');
  });
  it('rejects an in-flight request when the worker crashes', async () => {
    await initialize(); const pending = detector.detect(bitmap, 1); FakeWorker.instance.onerror!();
    await expect(pending).rejects.toThrow('stopped unexpectedly'); expect(FakeWorker.instance.terminate).toHaveBeenCalled();
  });
});
