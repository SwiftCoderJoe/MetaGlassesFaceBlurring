import { describe, expect, it } from 'vitest';
import { MaskTracker } from './MaskTracker';
import type { Face } from '../vision/types';

const face = (x = 0.2, y = 0.3): Face => ({ box: { x, y, width: 0.2, height: 0.2 }, confidence: 0.9 });

describe('temporary mask retention', () => {
  it('covers the full current and previous face during motion', () => {
    const tracker = new MaskTracker();
    tracker.update([face()], 100);
    const masks = tracker.update([face(0.3)], 200);
    expect(masks).toHaveLength(1);
    expect(masks[0].box.x).toBe(0.2);
    expect(masks[0].box.x + masks[0].box.width).toBe(0.5);
    expect(tracker.update([], 400)).toHaveLength(1);
    expect(tracker.update([], 501)).toEqual([]);
  });
  it('expires old positions even while the same face remains visible', () => {
    const tracker = new MaskTracker();
    tracker.update([face()], 0);
    tracker.update([face(0.3)], 200);
    expect(tracker.update([face(0.35)], 301)[0].box.x).toBe(0.3);
  });
  it('retains lost faces independently and allows new faces to enter', () => {
    const tracker = new MaskTracker();
    tracker.update([face(), face(0.7)], 0);
    expect(tracker.update([face(0.22), face(0.7, 0.75)], 100)).toHaveLength(3);
    expect(tracker.update([], 401)).toEqual([]);
  });
  it('does not retain caller mutations or masks from a previous source', () => {
    const tracker = new MaskTracker();
    const source = face(); tracker.update([source], 200);
    source.box.x = 0.8;
    expect(tracker.update([], 250)[0].box.x).toBe(0.2);
    tracker.reset();
    expect(tracker.update([], 0)).toEqual([]);
  });
  it('links masks to the detections that updated them this frame', () => {
    const tracker = new MaskTracker();
    tracker.update([face(), face(0.7)], 0);
    const masks = tracker.update([face(0.71)], 100);
    expect(masks.find(mask => mask.box.x >= 0.7)?.current).toBe(0);
    expect(masks.find(mask => mask.box.x < 0.7)?.current).toBeUndefined();
    expect(tracker.update([], 100).every(mask => mask.current === undefined)).toBe(true);
  });
  it('rejects invalid and out-of-order geometry', () => {
    const tracker = new MaskTracker();
    tracker.update([], 200);
    expect(() => tracker.update([face()], 199)).toThrow();
    expect(() => tracker.update([{ ...face(), box: { ...face().box, x: NaN } }], 201)).toThrow();
  });
});
