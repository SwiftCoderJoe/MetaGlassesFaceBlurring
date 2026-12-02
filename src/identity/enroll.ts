import type { Detector } from '../vision/types';
import type { Embedder } from './FaceEmbedder';

const MIN_ENROLL_FACE_PIXELS = 80;

// A problem with the picture, as opposed to a detector or model failure.
export class SampleError extends Error {}

// Build one face descriptor for registration. Exactly one clear face must be
// visible, so a bystander can never be enrolled by accident.
export async function faceSample(source: ImageBitmap, detector: Detector, embedder: Embedder, frameId: number, timestamp?: number): Promise<Float32Array> {
  const transferred = await createImageBitmap(source);
  const result = await detector.detect(transferred, frameId, timestamp);
  if (result.faces.length === 0) throw new SampleError('No face was found. Use a clear, front-facing picture.');
  if (result.faces.length > 1) throw new SampleError('More than one face was found. Only the person being registered should be in the picture.');
  const [face] = result.faces;
  if ((face.keypoints?.length ?? 0) < 2) throw new SampleError('The face could not be aligned. Try a more front-facing picture.');
  if (Math.min(face.box.width * source.width, face.box.height * source.height) < MIN_ENROLL_FACE_PIXELS) {
    throw new SampleError('The face is too small. Move closer or use a larger picture.');
  }
  return embedder.embed(source, face);
}
