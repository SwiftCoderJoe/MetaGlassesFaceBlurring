import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';

declare global {
  interface Window {
    cameraTest: {
      requests: MediaStreamConstraints[];
      streams: MediaStream[];
      grant: (() => void)[];
      offsetX: number;
      setHidden(hidden: boolean): void;
    };
  }
}

async function syntheticCamera(page: Page, permission: 'allow' | 'deny' | 'defer' = 'allow', wide = false) {
  await page.addInitScript(({ permission, wide }) => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    window.cameraTest = { requests: [], streams: [], grant: [], offsetX: 0, setHidden(value) { hidden = value; document.dispatchEvent(new Event('visibilitychange')); } };
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [
      { kind: 'videoinput', deviceId: 'camera-a', label: 'Test camera A', groupId: 'a' },
      { kind: 'videoinput', deviceId: 'camera-b', label: 'Test camera B', groupId: 'b' },
    ] });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
      window.cameraTest.requests.push(constraints);
      if (permission === 'deny') throw new DOMException('Denied for this test', 'NotAllowedError');
      const image = new Image(); image.src = '/examples/astronaut.png'; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = wide ? 1280 : 640; canvas.height = wide ? 720 : 480;
      const context = canvas.getContext('2d')!;
      const draw = () => {
        context.fillStyle = '#e5e9ef'; context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, (canvas.width - canvas.height) / 2 + window.cameraTest.offsetX, 0, canvas.height, canvas.height);
        // A corner marker lets the test wait for processing of the moved source,
        // rather than accidentally checking the preceding frame's face count.
        context.fillStyle = `rgb(${window.cameraTest.offsetX + 128},90,90)`; context.fillRect(0, 0, 16, 16);
      };
      draw(); const stream = canvas.captureStream(30);
      const interval = setInterval(draw, 33);
      const track = stream.getVideoTracks()[0]; const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(interval); stop(); };
      window.cameraTest.streams.push(stream);
      if (permission === 'defer') await new Promise<void>(resolve => window.cameraTest.grant.push(resolve));
      return stream;
    } });
  }, { permission, wide });
}

async function worker(page: Page, detection = "postMessage({id:data.id,type:'result',frameId:data.frameId,faces:[{box:{x:.38,y:.14,width:.16,height:.21},confidence:1}],inferenceMs:1})") {
  await page.route('**/vision-worker.js', route => route.fulfill({ contentType: 'application/javascript', body:
    `let count=0;onmessage=({data})=>{if(data.type==='init')postMessage({id:data.id,type:'ready',initMs:1});else{count++;data.bitmap.close();${detection}}}` }));
}

async function start(page: Page) {
  await page.goto('/'); await page.getByRole('button', { name: 'Live camera' }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
}

test('wide synthetic camera counts one moving face with the real model and exports blurred pixels', async ({ page }, testInfo) => {
  await syntheticCamera(page, 'allow', true); const external: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (url.protocol !== 'blob:' && !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) external.push(request.url()); });
  await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('1 face detected');
  await expect(page.locator('video')).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraTest.requests[0].audio)).toBe(false);
  await page.getByRole('button', { name: 'Take snapshot' }).click();
  const pending = page.waitForEvent('download'); await page.getByRole('link', { name: 'Download PNG' }).click();
  const path = testInfo.outputPath('camera-blurred.png'); await (await pending).saveAs(path);
  const result = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const original = await sharp('tests/fixtures/astronaut.png').resize(720, 720).extend({ left: 280, right: 280, top: 0, bottom: 0, background: '#e5e9ef' }).ensureAlpha().raw().toBuffer();
  expect(result.info.width).toBe(1280); expect(result.info.height).toBe(720);
  let difference = 0;
  for (let y = 120; y < 210; y++) for (let x = 550; x < 645; x++) { const offset = (y * 1280 + x) * 4; difference += Math.abs(original[offset] - result.data[offset]); }
  expect(difference / (90 * 95)).toBeGreaterThan(8);
  for (const x of [-100, 100, 0]) {
    await page.evaluate(x => { window.cameraTest.offsetX = x; }, x);
    await expect.poll(() => page.getByTestId('processed-camera').evaluate(canvas => (canvas as HTMLCanvasElement).getContext('2d')!.getImageData(2, 2, 1, 1).data[0])).toBe(x + 128);
    await expect(page.getByRole('status')).toContainText('1 face detected');
  }
  expect(external).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('camera-workflow.png'), fullPage: true });
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await expect(page.getByTestId('processed-camera')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraTest.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
});

test('camera denial explains recovery and leaves export disabled', async ({ page }) => {
  await syntheticCamera(page, 'deny'); await worker(page); await start(page);
  await expect(page.getByRole('alert')).toContainText('Camera access was denied');
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
  await expect(page.getByTestId('processed-camera')).toBeHidden();
});

test('stop while permission is pending releases a late stream without publication', async ({ page }) => {
  await syntheticCamera(page, 'defer'); await worker(page); await start(page);
  await expect.poll(() => page.evaluate(() => window.cameraTest.grant.length)).toBe(1);
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await page.evaluate(() => window.cameraTest.grant[0]());
  await expect.poll(() => page.evaluate(() => window.cameraTest.streams[0].getTracks()[0].readyState)).toBe('ended');
  await expect(page.getByTestId('processed-camera')).toBeHidden();
});

test('switching cameras and leaving the camera tab releases previous streams', async ({ page }) => {
  await syntheticCamera(page); await worker(page); await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await page.getByRole('combobox', { name: 'Camera' }).selectOption('camera-b');
  await expect.poll(() => page.evaluate(() => window.cameraTest.requests.length)).toBe(2);
  expect(await page.evaluate(() => window.cameraTest.streams[0].getTracks()[0].readyState)).toBe('ended');
  expect(await page.evaluate(() => (window.cameraTest.requests[1].video as MediaTrackConstraints).deviceId)).toEqual({ exact: 'camera-b' });
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await page.getByRole('button', { name: /Registered people/ }).click();
  expect(await page.evaluate(() => window.cameraTest.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  await expect(page.getByTestId('processed-camera')).toHaveCount(0);
});

test('hidden pages clear output and resume with a new camera session', async ({ page }) => {
  await syntheticCamera(page); await worker(page); await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await page.getByRole('button', { name: 'Take snapshot' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  await page.evaluate(() => window.cameraTest.setHidden(true));
  await expect(page.getByTestId('processed-camera')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraTest.streams[0].getTracks()[0].readyState)).toBe('ended');
  await page.evaluate(() => window.cameraTest.setHidden(false));
  await expect.poll(() => page.evaluate(() => window.cameraTest.requests.length)).toBe(2);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
});

test('a camera disconnect clears previously processed output', async ({ page }) => {
  await syntheticCamera(page); await worker(page); await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await page.evaluate(() => window.cameraTest.streams[0].getVideoTracks()[0].dispatchEvent(new Event('ended')));
  await expect(page.getByRole('alert')).toContainText('disconnected');
  await expect(page.getByTestId('processed-camera')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
});

test('inference errors after a processed frame clear preview and snapshots', async ({ page }) => {
  await syntheticCamera(page);
  await worker(page, "if(count===1)postMessage({id:data.id,type:'result',frameId:data.frameId,faces:[],inferenceMs:1});else setTimeout(()=>postMessage({id:data.id,type:'error',message:'Inference failed'}),500)");
  await start(page); await expect(page.getByTestId('processed-camera')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Inference failed');
  await expect(page.getByTestId('processed-camera')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
});

test('camera inference timeout cannot enable export', async ({ page }) => {
  await syntheticCamera(page); await worker(page, '/* Deliberately never reply. */'); await start(page);
  await expect(page.getByRole('alert')).toContainText('timed out');
  await expect(page.getByTestId('processed-camera')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
});

test('camera controls fit a mobile viewport', async ({ page }) => {
  await syntheticCamera(page); await worker(page); await page.setViewportSize({ width: 390, height: 844 }); await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
