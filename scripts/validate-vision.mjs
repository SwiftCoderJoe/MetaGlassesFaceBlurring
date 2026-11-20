import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';

const base = process.env.VALIDATION_URL ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.goto(base);
  const fixtureNames = ['astronaut', 'crew', 'wide', 'no-face'];
  const fixtures = await Promise.all(fixtureNames.map(async (name) => ({ name, bytes: [...await readFile(`tests/fixtures/${name}.png`)] })));
  const results = await page.evaluate(async (fixtures) => {
    const results = [];
    for (const model of ['full', 'short']) {
      for (const delegate of ['CPU', 'GPU']) {
        for (const mode of ['IMAGE', 'VIDEO']) {
          const worker = new Worker(new URL('/vision-worker.js', location.href));
          let nextId = 0;
          const request = (data, transfer = []) => new Promise((resolve, reject) => {
            const id = ++nextId;
            const timer = setTimeout(() => { worker.terminate(); reject(new Error('Worker timed out')); }, 30000);
            worker.onmessage = ({data: result}) => { if (result.id !== id) return; clearTimeout(timer); result.type === 'error' ? reject(new Error(result.message)) : resolve(result); };
            worker.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message)); };
            worker.postMessage({ ...data, id }, transfer);
          });
          try {
            const init = await request({ type: 'init', model, delegate, mode });
            let timestamp = 0;
            for (const fixture of fixtures) {
              const image = new Blob([new Uint8Array(fixture.bytes)], {type: 'image/png'});
              const samples = [];
              let result;
              for (let i = 0; i < 6; i++) {
                const bitmap = await createImageBitmap(image);
                result = await request({type: 'detect', bitmap, frameId: i, timestamp: timestamp += 40}, [bitmap]);
                if (i) samples.push(result.inferenceMs);
              }
              results.push({ model, delegate, mode, fixture: fixture.name, initMs: init.initMs, faces: result.faces, meanInferenceMs: samples.reduce((a,b) => a+b,0)/samples.length });
            }
          } catch(error) {
            results.push({model, delegate, mode, error: String(error)});
          } finally { worker.terminate(); }
        }
      }
    }
    return results;
  }, fixtures);
  const annotations = JSON.parse(await readFile('tests/fixtures/annotations.json', 'utf8'));
  annotations.wide = { width: 1280, height: 720, faces: annotations.crew.faces.map(b => ({x:230+b.x*820/1041,y:90+b.y*535/679,width:b.width*820/1041,height:b.height*535/679})) };
  const intersection = (a,b) => Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
  for (const row of results) {
    if (row.error) continue;
    const truth = annotations[row.fixture];
    const boxes = row.faces.map(({box:b}) => ({x:b.x*truth.width,y:b.y*truth.height,width:b.width*truth.width,height:b.height*truth.height}));
    const matched = new Set(); let truePositives=0;
    for (const face of truth.faces) {
      const candidates=boxes.map((b,index)=>({index,iou:intersection(face,b)/(face.width*face.height+b.width*b.height-intersection(face,b))})).filter(x=>!matched.has(x.index)).sort((a,b)=>b.iou-a.iou);
      if(candidates[0]?.iou>=0.5){ matched.add(candidates[0].index);truePositives++; }
    }
    row.metrics = { truePositives, falsePositives:boxes.length-truePositives, falseNegatives:truth.faces.length-truePositives,
      minMaskCoverage:truth.faces.length ? Math.min(...truth.faces.map(face=>Math.max(0,...boxes.map(b=>intersection(face,{x:b.x-b.width*0.35,y:b.y-b.height*0.35,width:b.width*1.7,height:b.height*1.7})/(face.width*face.height))))) : 1 };
  }
  await mkdir('artifacts', { recursive: true });
  const report = { date: new Date().toISOString(), confidence:0.46, padding:0.35, passPolicy:{IMAGE:'Full frame plus two overlapping crops at aspect ratio >= 1.65',VIDEO:'One full-frame inference per frame'}, scope:'Small smoke set, not an independent accuracy benchmark. Wide scene derives from the crew photo.', browser: browser.version(), platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model, results };
  await writeFile('artifacts/vision-validation.json', JSON.stringify(report, null, 2));
  for (const row of results) console.log(`${row.model}/${row.delegate}/${row.mode} ${row.fixture ?? ''}: ${row.error ?? `${row.faces.length} faces, ${row.meanInferenceMs.toFixed(1)} ms`}`);
  const expected = {astronaut: 1, crew: 5, wide: 5, 'no-face': 0};
  const gate = results.filter(r => r.model === 'full' && r.delegate === 'CPU');
  if (gate.length !== 8 || gate.some(r=>r.error || r.faces.length !== expected[r.fixture] || r.metrics.falseNegatives || r.metrics.minMaskCoverage < 0.95)) process.exitCode = 1;
} finally { await browser.close(); }
