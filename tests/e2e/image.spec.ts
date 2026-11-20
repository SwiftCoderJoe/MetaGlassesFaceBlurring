import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';

const upload = (page: Page, file: string) => page.getByTestId('image-input').setInputFiles(`tests/fixtures/${file}`);

test('real detector blurs a portrait and downloads changed pixels at original dimensions', async ({ page }, testInfo) => {
  const external: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if(url.protocol !== 'blob:' && !url.hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Download PNG' })).toBeDisabled();
  await upload(page, 'astronaut.png');
  await expect(page.getByTestId('processed-image')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('1 face blurred');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PNG' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('astronaut-blurred.png');
  const path = testInfo.outputPath('portrait-blurred.png');
  await download.saveAs(path);
  const output = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const original = await sharp('tests/fixtures/astronaut.png').ensureAlpha().raw().toBuffer();
  expect(output.info.width).toBe(512); expect(output.info.height).toBe(512);
  let faceDifference=0, facePixels=0;
  for(let y=80;y<170;y++) for(let x=185;x<265;x++) { const offset=(y*512+x)*4; faceDifference+=Math.abs(original[offset]-output.data[offset]);facePixels++; }
  expect(faceDifference/facePixels).toBeGreaterThan(10);
  // A control region well outside every mask remains unchanged (allow color conversion tolerance).
  let controlDifference=0;
  for(let y=400;y<430;y++) for(let x=30;x<60;x++) { const offset=(y*512+x)*4;controlDifference+=Math.abs(original[offset]-output.data[offset]); }
  expect(controlDifference/900).toBeLessThan(2);
  expect(external).toEqual([]);
  await page.screenshot({path:testInfo.outputPath('image-workflow.png'),fullPage:true});
});

test('finds and burns blur into all five faces in a real group and clears the output', async ({page},testInfo)=>{
  await page.goto('/');await upload(page,'crew.png');
  await expect(page.getByRole('status')).toContainText('5 faces blurred');
  const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download PNG'}).click();
  const download=await pending;const path=testInfo.outputPath('crew-blurred.png');await download.saveAs(path);
  const output=await sharp(path).ensureAlpha().raw().toBuffer();
  const original=await sharp('tests/fixtures/crew.png').ensureAlpha().raw().toBuffer();
  const annotations=JSON.parse(await readFile('tests/fixtures/annotations.json','utf8')).crew;
  for(const face of annotations.faces){
    let difference=0,count=0;
    for(let y=face.y;y<face.y+face.height;y++)for(let x=face.x;x<face.x+face.width;x++){const offset=(y*1041+x)*4;difference+=Math.abs(original[offset]-output[offset]);count++;}
    expect(difference/count).toBeGreaterThan(8);
  }
  await page.getByRole('button',{name:'Clear image'}).click();
  await expect(page.getByTestId('processed-image')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Download PNG'})).toBeDisabled();
});

test('no-face result is explicit and preserves the pixels', async({page},testInfo)=>{
  await page.goto('/');await upload(page,'no-face.png');
  await expect(page.getByRole('status')).toContainText('0 faces blurred');
  const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download PNG'}).click();
  const download=await pending;const path=testInfo.outputPath('no-face.png');await download.saveAs(path);
  expect(await sharp(path).ensureAlpha().raw().toBuffer()).toEqual(await sharp('tests/fixtures/no-face.png').ensureAlpha().raw().toBuffer());
});

test('rejects invalid input and removes the previous download',async({page})=>{
  await page.goto('/');await upload(page,'astronaut.png');
  await expect(page.getByTestId('processed-image')).toBeVisible();
  await page.getByTestId('image-input').setInputFiles({name:'broken.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
  await expect(page.getByRole('alert')).toContainText('could not be opened');
  await expect(page.getByTestId('processed-image')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Download PNG'})).toBeDisabled();
});

test('worker failure never publishes input or enables download',async({page})=>{
  await page.route('**/vision-worker.js',route=>route.fulfill({contentType:'application/javascript',body:"onmessage=({data})=>postMessage({id:data.id,type:'error',message:'Model unavailable'})"}));
  await page.goto('/');await upload(page,'astronaut.png');
  await expect(page.getByRole('alert')).toContainText('Model unavailable');
  await expect(page.getByTestId('processed-image')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Download PNG'})).toBeDisabled();
});

test('a replaced image cannot publish a stale worker result',async({page})=>{
  await page.route('**/vision-worker.js',route=>route.fulfill({contentType:'application/javascript',body:`onmessage=({data})=>{if(data.type==='init')postMessage({id:data.id,type:'ready'});else setTimeout(()=>{data.bitmap.close();postMessage({id:data.id,frameId:data.frameId,type:'result',faces:[],inferenceMs:1})},300)}` }));
  await page.goto('/');await upload(page,'astronaut.png');
  await expect(page.getByText('Processing locally')).toBeVisible();
  await upload(page,'no-face.png');
  await expect(page.getByRole('status')).toContainText('640 × 480');
  const download=page.getByRole('link',{name:'Download PNG'});
  await expect(download).toHaveAttribute('download','no-face-blurred.png');
});

test('Gaussian fallback and native blur alter face pixels and preserve the background',async({page})=>{
  await page.goto('/');
  const result=await page.evaluate(async()=>{
    // @ts-expect-error Vite serves this browser module directly for the integration test.
    const {renderBlurred,supportsCanvasBlur}=await import('/src/rendering/BlurRenderer.ts');
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#4060a0';ctx.fillRect(0,0,128,128);
    for(let y=40;y<88;y++)for(let x=40;x<88;x++){ctx.fillStyle=(x+y)%2?'white':'black';ctx.fillRect(x,y,1,1);}
    const source=await createImageBitmap(canvas);
    const values=[];
    for(const fallback of [false,true]){
      const r=await renderBlurred(source,[{box:{x:0.32,y:0.32,width:0.36,height:0.36},confidence:1}],1,fallback);
      const image=await createImageBitmap(r.blob);ctx.clearRect(0,0,128,128);ctx.drawImage(image,0,0);
      values.push({renderer:r.renderer,center:[...ctx.getImageData(64,64,1,1).data],background:[...ctx.getImageData(5,5,1,1).data]});image.close();
    }
    source.close();return {native:supportsCanvasBlur(),values};
  });
  expect(result.native).toBe(true);
  for(const r of result.values){expect(r.center[0]).toBeGreaterThan(100);expect(r.center[0]).toBeLessThan(155);expect(r.background).toEqual([64,96,160,255]);}
  expect(result.values[1].renderer).toBe('gaussian');
});

test('honors EXIF orientation and strips it from exported PNG', async({page},testInfo)=>{
  const bytes=await sharp(await readFile('tests/fixtures/astronaut.png')).resize(400,300).jpeg().withMetadata({orientation:6}).toBuffer();
  await page.goto('/');await page.getByTestId('image-input').setInputFiles({name:'rotated.jpg',mimeType:'image/jpeg',buffer:bytes});
  await expect(page.getByTestId('processed-image')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('300 × 400');
  const pending=page.waitForEvent('download');await page.getByRole('link',{name:'Download PNG'}).click();
  const file=await pending;const path=testInfo.outputPath('oriented.png');await file.saveAs(path);
  const metadata=await sharp(path).metadata();expect(metadata.width).toBe(300);expect(metadata.height).toBe(400);expect(metadata.orientation).toBeUndefined();
});

test('mobile layout fits the viewport',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  await expect(page.getByRole('button',{name:'Choose an image'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('processes the wider-scene fixture through overlapping detection passes',async({page})=>{
  await page.goto('/');await upload(page,'wide.png');
  await expect(page.getByRole('status')).toContainText('5 faces blurred');
  await expect(page.getByRole('status')).toContainText('1280 × 720');
  await expect(page.getByRole('link',{name:'Download PNG'})).toBeVisible();
});
