import type { Face } from '../vision/types';
import { paddedRect } from './geometry';
import { gaussianBlur } from './gaussian';

function canvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = width; element.height = height;
  const context = element.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas processing is not supported by this browser.');
  return { element, context };
}

export function supportsCanvasBlur(): boolean {
  const { element, context } = canvas(24, 24);
  context.fillStyle = 'white'; context.fillRect(0, 0, 24, 24);
  context.filter = 'blur(3px)';
  context.fillStyle = 'black'; context.fillRect(10, 0, 4, 24);
  const value = context.getImageData(9, 12, 1, 1).data[0];
  element.width = 0;
  return value > 10 && value < 245;
}

let nativeBlur: boolean | undefined;

// The caller owns the completed canvas. Raw pixels are confined to staging canvases.
export function renderBlurredFrame(source: ImageBitmap, faces: readonly Face[], strength = 1, forceFallback = false) {
  if (!Number.isFinite(strength) || strength < 0.75 || strength > 1.6) throw new Error('Invalid blur strength.');
  const original = canvas(source.width, source.height);
  // Flatten transparency before filtering so hidden RGB and metadata are not carried into export.
  original.context.fillStyle = 'white'; original.context.fillRect(0, 0, source.width, source.height);
  original.context.drawImage(source, 0, 0);
  const output = canvas(source.width, source.height);
  output.context.drawImage(original.element, 0, 0);
  const native = !forceFallback && (nativeBlur ??= supportsCanvasBlur());
  let completed = false;
  try {
    for (const face of faces) {
      const rect = paddedRect(face.box, source.width, source.height);
      const sigma = Math.max(8, Math.min(rect.width, rect.height) * 0.11) * strength;
      const margin = Math.ceil(sigma * 3);
      const left = Math.max(0, rect.x - margin), top = Math.max(0, rect.y - margin);
      const right = Math.min(source.width, rect.x + rect.width + margin), bottom = Math.min(source.height, rect.y + rect.height + margin);
      const scale = native ? 1 : Math.min(1, 192 / Math.max(right - left, bottom - top));
      const scratch = canvas(Math.max(1, Math.ceil((right - left) * scale)), Math.max(1, Math.ceil((bottom - top) * scale)));
      const effect = canvas(scratch.element.width, scratch.element.height);
      try {
        scratch.context.drawImage(original.element, left, top, right - left, bottom - top, 0, 0, scratch.element.width, scratch.element.height);
        if (native) {
          effect.context.filter = `blur(${sigma}px)`;
          effect.context.drawImage(scratch.element, 0, 0);
        } else {
          const pixels = scratch.context.getImageData(0, 0, scratch.element.width, scratch.element.height);
          const blurred = gaussianBlur(pixels.data, pixels.width, pixels.height, Math.max(0.5, sigma * scale));
          pixels.data.set(blurred); effect.context.putImageData(pixels, 0, 0);
        }
        output.context.save();
        output.context.beginPath(); output.context.rect(rect.x, rect.y, rect.width, rect.height); output.context.clip();
        // Replace the region; never blend a partly transparent blur over raw facial detail.
        output.context.clearRect(rect.x, rect.y, rect.width, rect.height);
        output.context.fillStyle = 'white'; output.context.fillRect(rect.x, rect.y, rect.width, rect.height);
        output.context.drawImage(effect.element, 0, 0, effect.element.width, effect.element.height, left, top, right - left, bottom - top);
        output.context.restore();
      } finally { scratch.element.width = 0; effect.element.width = 0; }
    }
    completed = true;
    return { canvas: output.element, renderer: native ? 'canvas' as const : 'gaussian' as const };
  } finally { original.element.width = 0; if (!completed) output.element.width = 0; }
}

export function encodePNG(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('PNG export failed.')), 'image/png'));
}

export async function renderBlurred(source: ImageBitmap, faces: readonly Face[], strength = 1, forceFallback = false) {
  const rendered = renderBlurredFrame(source, faces, strength, forceFallback);
  try { return { blob: await encodePNG(rendered.canvas), renderer: rendered.renderer }; }
  finally { rendered.canvas.width = 0; }
}
