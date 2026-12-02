// Face descriptors are 128-dimensional vectors from the dlib-derived ResNet in
// face-api. Two images of the same person are usually closer than 0.6 in
// Euclidean distance. The default threshold here is deliberately stricter: a
// false match would leave a non-consenting person's face visible, while a
// missed match only blurs a registered person.
export const EMBEDDING_SIZE = 128;
export const MATCH_THRESHOLD = 0.45;

export interface Enrollment { id: string; name: string; embeddings: readonly Float32Array[] }
export interface Match { person: Enrollment; distance: number }

export function assertEmbedding(embedding: ArrayLike<number>): void {
  if (embedding.length !== EMBEDDING_SIZE) throw new Error('The face descriptor has an unexpected size.');
  for (let index = 0; index < embedding.length; index++) {
    if (!Number.isFinite(embedding[index])) throw new Error('The face descriptor contains invalid values.');
  }
}

export function distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error('Face descriptors have different sizes.');
  let sum = 0;
  for (let index = 0; index < a.length; index++) { const delta = a[index] - b[index]; sum += delta * delta; }
  return Math.sqrt(sum);
}

// Return the closest registered person whose nearest stored sample is within
// the threshold. Anything else, including an empty registry, is "unknown".
export function bestMatch(embedding: ArrayLike<number>, people: readonly Enrollment[], threshold = MATCH_THRESHOLD): Match | null {
  if (!Number.isFinite(threshold) || threshold <= 0) throw new Error('Invalid match threshold.');
  let best: Match | null = null;
  for (const person of people) {
    for (const sample of person.embeddings) {
      const value = distance(embedding, sample);
      if (value < threshold && (!best || value < best.distance)) best = { person, distance: value };
    }
  }
  return best;
}
