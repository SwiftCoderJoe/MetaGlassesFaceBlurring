import { assertBox, type Box, type Face } from '../vision/types';

function iou(a: Box, b: Box): number {
  const area = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return area / (a.width * a.height + b.width * b.height - area);
}

// Tracks describe geometry only. Always include the current boxes in full, plus
// recently observed boxes, so association cannot shrink a moving face's mask.
export class MaskTracker {
  private tracks: { face: Face; lastSeen: number }[][] = [];
  private lastTimestamp = -Infinity;

  constructor(private retentionMs = 300) {}

  update(faces: readonly Face[], timestamp: number): Face[] {
    if (!Number.isFinite(timestamp) || timestamp < this.lastTimestamp) throw new Error('Invalid camera frame timestamp.');
    this.lastTimestamp = timestamp;
    for (const face of faces) assertBox(face.box);
    const remaining = this.tracks.map(track => track.filter(item => timestamp - item.lastSeen <= this.retentionMs)).filter(track => track.length);
    const next: typeof this.tracks = [];
    for (const face of faces) {
      let best = -1, score = 0.15;
      remaining.forEach((track, index) => { const overlap = iou(track[track.length - 1].face.box, face.box); if (overlap > score) { best = index; score = overlap; } });
      const history = best >= 0 ? remaining.splice(best, 1)[0] : [];
      // Clone worker-owned values so later callers cannot move an existing mask.
      const item = { face: { box: { ...face.box }, confidence: face.confidence }, lastSeen: timestamp };
      next.push([...history, item]);
    }
    this.tracks = [...next, ...remaining];
    return this.tracks.map(track => {
      const x = Math.min(...track.map(item => item.face.box.x)), y = Math.min(...track.map(item => item.face.box.y));
      const right = Math.max(...track.map(item => item.face.box.x + item.face.box.width));
      const bottom = Math.max(...track.map(item => item.face.box.y + item.face.box.height));
      return { box: { x, y, width: right - x, height: bottom - y }, confidence: track[track.length - 1].face.confidence };
    });
  }

  reset() { this.tracks = []; this.lastTimestamp = -Infinity; }
}
