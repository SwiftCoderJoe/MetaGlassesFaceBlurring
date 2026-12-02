import type { Face } from '../vision/types';
import type { Embedder } from '../identity/FaceEmbedder';
import { bestMatch, MATCH_THRESHOLD, type Enrollment } from '../identity/matching';

export interface FaceDecision { exempt: boolean; name?: string; distance?: number }
export interface IdentityPolicy {
  decide(source: CanvasImageSource & { width: number; height: number }, faces: readonly Face[]): Promise<FaceDecision[]>;
}

// The PoC default: every detected face is blurred.
export const blurEveryone: IdentityPolicy = { decide: async (_source, faces) => faces.map(() => ({ exempt: false })) };

export interface RegisteredFaceOptions {
  threshold: number;
  // Faces beyond this budget per frame stay blurred rather than slowing capture.
  maxFaces: number;
  // Smaller faces do not carry enough detail for a reliable match.
  minFacePixels: number;
}

// Blur everyone except faces that match an explicitly registered person.
// Unknown, ambiguous, too-small, or failed faces always remain blurred.
export class RegisteredFacePolicy implements IdentityPolicy {
  lastError?: string;
  private options: RegisteredFaceOptions;

  constructor(private registry: { people(): readonly Enrollment[] }, private embedder: Embedder, options: Partial<RegisteredFaceOptions> = {}) {
    this.options = { threshold: MATCH_THRESHOLD, maxFaces: 4, minFacePixels: 48, ...options };
  }

  async decide(source: CanvasImageSource & { width: number; height: number }, faces: readonly Face[]): Promise<FaceDecision[]> {
    const decisions: FaceDecision[] = faces.map(() => ({ exempt: false }));
    if (!this.registry.people().length) return decisions;
    const size = (face: Face) => Math.min(face.box.width * source.width, face.box.height * source.height);
    const candidates = faces.map((_, index) => index)
      .filter(index => (faces[index].keypoints?.length ?? 0) >= 2 && size(faces[index]) >= this.options.minFacePixels)
      .sort((a, b) => size(faces[b]) - size(faces[a]))
      .slice(0, this.options.maxFaces);
    for (const index of candidates) {
      try {
        const embedding = await this.embedder.embed(source, faces[index]);
        // Read the registry after the await so a removal during inference applies to this frame.
        const match = bestMatch(embedding, this.registry.people(), this.options.threshold);
        if (match) decisions[index] = { exempt: true, name: match.person.name, distance: match.distance };
        this.lastError = undefined;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : 'Face recognition failed.';
      }
    }
    return decisions;
  }
}
