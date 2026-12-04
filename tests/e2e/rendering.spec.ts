import { test, expect } from '@playwright/test';

test('Gaussian fallback and native blur alter face pixels and preserve the background', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    // @ts-expect-error Vite serves this browser module directly for the integration test.
    const { renderBlurredFrame, supportsCanvasBlur } = await import('/src/rendering/BlurRenderer.ts');
    const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#4060a0'; ctx.fillRect(0, 0, 128, 128);
    for (let y = 40; y < 88; y++) for (let x = 40; x < 88; x++) { ctx.fillStyle = (x + y) % 2 ? 'white' : 'black'; ctx.fillRect(x, y, 1, 1); }
    const source = await createImageBitmap(canvas);
    const values = [];
    for (const fallback of [false, true]) {
      const r = renderBlurredFrame(source, [{ box: { x: 0.32, y: 0.32, width: 0.36, height: 0.36 }, confidence: 1 }], 1, fallback);
      const out = (r.canvas as HTMLCanvasElement).getContext('2d')!;
      values.push({ renderer: r.renderer, center: [...out.getImageData(64, 64, 1, 1).data], background: [...out.getImageData(5, 5, 1, 1).data] });
      r.canvas.width = 0;
    }
    source.close(); return { native: supportsCanvasBlur(), values };
  });
  expect(result.native).toBe(true);
  for (const r of result.values) { expect(r.center[0]).toBeGreaterThan(100); expect(r.center[0]).toBeLessThan(155); expect(r.background).toEqual([64, 96, 160, 255]); }
  expect(result.values[1].renderer).toBe('gaussian');
});
