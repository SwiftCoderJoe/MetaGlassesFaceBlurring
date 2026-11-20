import type { Face } from '../vision/types';

// Identity exemptions can later implement this contract independently of detection.
export interface BlurPolicy { select(faces: readonly Face[]): readonly Face[] }
export const blurAllPolicy: BlurPolicy = { select: (faces) => faces };
