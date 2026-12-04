import { test, expect, type Page } from '@playwright/test';
import { BLURRED_PHOTO_DIFFERENCE, dataUrl, MISSING_FACES, portraitPath, snapshotDifference, syntheticCamera } from './support';

async function worker(page: Page, detection = "postMessage({id:data.id,type:'result',frameId:data.frameId,faces:[{box:{x:.38,y:.14,width:.16,height:.21},confidence:1}],inferenceMs:1})") {
  await page.route('**/vision-worker.js', route => route.fulfill({ contentType: 'application/javascript', body:
    `let count=0;onmessage=({data})=>{if(data.type==='init')postMessage({id:data.id,type:'ready',initMs:1});else{count++;data.bitmap.close();${detection}}}` }));
}

async function start(page: Page) {
  await page.goto('/'); await page.getByRole('button', { name: 'Live camera' }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
}

test('wide synthetic camera counts one moving face with the real model and exports blurred pixels', async ({ page }, testInfo) => {
  test.skip(!portraitPath, MISSING_FACES);
  await syntheticCamera(page, { wide: true, images: { portrait: dataUrl(portraitPath!) }, initialImage: 'portrait' }); const external: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (!['blob:', 'data:'].includes(url.protocol) && !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) external.push(request.url()); });
  await start(page);
  await expect(page.getByTestId('processed-camera')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('1 face detected');
  await expect(page.locator('video')).toHaveCount(0);
  expect(await page.evaluate(() => window.cameraTest.requests[0].audio)).toBe(false);
  await page.getByRole('button', { name: 'Take snapshot' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  const difference = await snapshotDifference(page);
  expect(difference.width).toBe(1280); expect(difference.height).toBe(720);
  expect(difference.photo).toBeGreaterThan(BLURRED_PHOTO_DIFFERENCE);
  expect(difference.background).toBeLessThan(2);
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
  await syntheticCamera(page, { permission: 'deny' }); await worker(page); await start(page);
  await expect(page.getByRole('alert')).toContainText('Camera access was denied');
  await expect(page.getByRole('button', { name: 'Take snapshot' })).toBeDisabled();
  await expect(page.getByTestId('processed-camera')).toBeHidden();
});

test('stop while permission is pending releases a late stream without publication', async ({ page }) => {
  await syntheticCamera(page, { permission: 'defer' }); await worker(page); await start(page);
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
