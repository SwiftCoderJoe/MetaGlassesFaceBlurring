import { assertBox, type Box, type Face } from '../vision/types';

function iou(a: Box, b: Box): number {
  const area = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return area / (a.width * a.height + b.width * b.height - area);
}

function smoothBox(previous: Box, current: Box): Box {
  const movement = Math.hypot(
    current.x + current.width / 2 - previous.x - previous.width / 2,
    current.y + current.height / 2 - previous.y - previous.height / 2,
  );
  const snapDistance = Math.max(previous.width, previous.height, current.width, current.height) * 0.5;
  const weight = movement > snapDistance ? 1 : 0.5;
  return {
    x: previous.x + (current.x - previous.x) * weight,
    y: previous.y + (current.y - previous.y) * weight,
    width: previous.width + (current.width - previous.width) * weight,
    height: previous.height + (current.height - previous.height) * weight,
  };
}

// `current` is the index of this frame's detection that updated the track, so a
// policy decision made for that detection can be applied to the whole mask.
// Retained-only masks have no `current` and are always blurred.
export interface TrackedMask extends Face { current?: number }

export class MaskTracker {
  private tracks: { face: Face; lastSeen: number }[] = [];
  private lastTimestamp = -Infinity;

  constructor(private retentionMs = 150) {}

  update(faces: readonly Face[], timestamp: number): TrackedMask[] {
    if (!Number.isFinite(timestamp) || timestamp < this.lastTimestamp) throw new Error('Invalid camera frame timestamp.');
    this.lastTimestamp = timestamp;
    for (const face of faces) assertBox(face.box);
    const remaining = this.tracks.filter(track => timestamp - track.lastSeen <= this.retentionMs);
    const next: typeof this.tracks = [];
    const updated = new Map<object, number>();
    for (const [current, face] of faces.entries()) {
      let best = -1, score = 0.15;
      remaining.forEach((track, index) => { const overlap = iou(track.face.box, face.box); if (overlap > score) { best = index; score = overlap; } });
      const previous = best >= 0 ? remaining.splice(best, 1)[0].face : undefined;
      // Keep worker-owned geometry private to the tracker.
      const item = { face: { box: previous ? smoothBox(previous.box, face.box) : { ...face.box }, confidence: face.confidence }, lastSeen: timestamp };
      updated.set(item, current);
      next.push(item);
    }
    this.tracks = [...next, ...remaining];
    return this.tracks.map(track => ({
      box: { ...track.face.box },
      confidence: track.face.confidence,
      ...(updated.has(track) ? { current: updated.get(track) } : {}),
    }));
  }

  reset() { this.tracks = []; this.lastTimestamp = -Infinity; }
}
