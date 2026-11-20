import { assertBox, type Box } from '../vision/types';

export interface PixelRect { x: number; y: number; width: number; height: number }
export function paddedRect(box: Box, width: number, height: number, padding = 0.35): PixelRect {
  assertBox(box);
  if (![width, height, padding].every(Number.isFinite) || width <= 0 || height <= 0 || padding < 0) throw new Error('Invalid image dimensions.');
  const x = Math.max(0, Math.floor((box.x - padding * box.width) * width));
  const y = Math.max(0, Math.floor((box.y - padding * box.height) * height));
  const right = Math.min(width, Math.ceil((box.x + (1 + padding) * box.width) * width));
  const bottom = Math.min(height, Math.ceil((box.y + (1 + padding) * box.height) * height));
  return { x, y, width: right - x, height: bottom - y };
}
