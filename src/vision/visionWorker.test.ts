import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

// Execute the shipped classic worker itself. The model boundary is substituted
// so tests can check which pixels/coordinate systems reach it without a browser.
const workerSource = readFileSync(new URL('../../public/vision-worker.js', import.meta.url), 'utf8');

function harness() {
  const replies: Record<string, unknown>[] = [];
  const found = () => ({ detections: [{ boundingBox: { originX: 400, originY: 180, width: 120, height: 120 }, categories: [{ score: 0.9 }] }] });
  const detect = vi.fn(found), detectForVideo = vi.fn(found);
  const createImageBitmap = vi.fn(async (_source, _x, _y, width, height) => ({ width, height, close: vi.fn() }));
  const self: { location: { href: string }; Vision?: unknown; postMessage(value: Record<string, unknown>): void; onmessage?: (event: { data: Record<string, unknown> }) => Promise<void> } = {
    location: { href: 'http://localhost/vision-worker.js' }, postMessage: value => { replies.push(value); },
  };
  const Vision = { FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) }, FaceDetector: { createFromOptions: vi.fn(async () => ({ detect, detectForVideo, close: vi.fn() })) } };
  self.Vision = Vision;
  vm.runInNewContext(workerSource, { self, Vision, URL, performance, createImageBitmap });
  const send = async (data: Record<string, unknown>) => { await self.onmessage!({ data }); return replies[replies.length - 1]; };
  return { send, detect, detectForVideo, createImageBitmap };
}

describe('shipped worker inference passes', () => {
  it.each([[1280, 720], [720, 1280], [640, 480]])('uses one full-frame VIDEO call at %i × %i, without shifted crop candidates', async (width, height) => {
    const worker = harness(); await worker.send({ id: 1, type: 'init', mode: 'VIDEO' });
    for (const [index, timestamp] of [100, 140, 180].entries()) {
      const bitmap = { width, height, close: vi.fn() };
      const result = await worker.send({ id: index + 2, type: 'detect', frameId: index + 1, timestamp, bitmap });
      expect(result.type).toBe('result'); expect(result.faces).toHaveLength(1);
      expect(worker.detectForVideo).toHaveBeenLastCalledWith(bitmap, timestamp);
      expect(bitmap.close).toHaveBeenCalledOnce();
    }
    expect(worker.detectForVideo).toHaveBeenCalledTimes(3);
    expect(worker.detect).not.toHaveBeenCalled();
    expect(worker.createImageBitmap).not.toHaveBeenCalled();
  });

  it('preserves wide IMAGE crop coverage and translates crop boxes to source coordinates', async () => {
    const worker = harness(); await worker.send({ id: 1, type: 'init', mode: 'IMAGE' });
    const bitmap = { width: 1280, height: 720, close: vi.fn() };
    const result = await worker.send({ id: 2, type: 'detect', frameId: 1, bitmap });
    expect(worker.detect).toHaveBeenCalledTimes(3);
    expect(worker.detectForVideo).not.toHaveBeenCalled();
    expect(worker.createImageBitmap).toHaveBeenNthCalledWith(1, bitmap, 0, 0, 832, 720);
    expect(worker.createImageBitmap).toHaveBeenNthCalledWith(2, bitmap, 448, 0, 832, 720);
    // Deliberately identical crop-local outputs show why extra crop candidates
    // can appear to the right if they do not describe the intended crop pixels.
    expect(result.faces).toMatchObject([
      { box: { x: 400 / 1280, y: 180 / 720, width: 120 / 1280 }, confidence: 0.9 },
      { box: { x: 848 / 1280, y: 180 / 720, width: 120 / 1280 }, confidence: 0.9 },
    ]);
    for (const face of result.faces as { box: { height: number } }[]) expect(face.box.height).toBeCloseTo(120 / 720);
    for (const crop of await Promise.all(worker.createImageBitmap.mock.results.map(result => result.value))) expect(crop.close).toHaveBeenCalledOnce();
  });

  it('keeps two distinct full-frame faces in live mode', async () => {
    const worker = harness();
    worker.detectForVideo.mockReturnValue({ detections: [
      { boundingBox: { originX: 100, originY: 150, width: 100, height: 100 }, categories: [{ score: 0.9 }] },
      { boundingBox: { originX: 800, originY: 150, width: 100, height: 100 }, categories: [{ score: 0.9 }] },
    ] });
    await worker.send({ id: 1, type: 'init', mode: 'VIDEO' });
    const result = await worker.send({ id: 2, type: 'detect', frameId: 1, timestamp: 100, bitmap: { width: 1280, height: 720, close: vi.fn() } });
    expect(result.faces).toHaveLength(2);
  });
});
