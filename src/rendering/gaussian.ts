// Separable Gaussian on a bounded working image, independent of Canvas filter support.
export function gaussianBlur(data: Uint8ClampedArray, width: number, height: number, sigma: number): Uint8ClampedArray {
  if (!Number.isFinite(sigma) || sigma <= 0) throw new Error('Invalid blur radius.');
  const radius = Math.ceil(sigma * 3);
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); kernel[i + radius] = v; sum += v; }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const intermediate = new Float32Array(data.length);
  const output = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const target = (y * width + x) * 4;
    for (let k = -radius; k <= radius; k++) {
      const source = (y * width + Math.min(width - 1, Math.max(0, x + k))) * 4;
      const weight = kernel[k + radius];
      for (let c = 0; c < 4; c++) intermediate[target + c] += data[source + c] * weight;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const target = (y * width + x) * 4;
    const channels = [0, 0, 0, 0];
    for (let k = -radius; k <= radius; k++) {
      const source = (Math.min(height - 1, Math.max(0, y + k)) * width + x) * 4;
      const weight = kernel[k + radius];
      for (let c = 0; c < 4; c++) channels[c] += intermediate[source + c] * weight;
    }
    for (let c = 0; c < 4; c++) output[target + c] = channels[c];
  }
  return output;
}
