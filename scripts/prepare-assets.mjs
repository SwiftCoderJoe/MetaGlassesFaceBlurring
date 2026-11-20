import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const models = [
  { name: 'full', sha256: '3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b' },
  { name: 'short', sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f' },
];
const pkg = JSON.parse(await readFile(root + 'node_modules/@mediapipe/tasks-vision/package.json'));
if (pkg.version !== '1.2.3') throw new Error('Unexpected MediaPipe version; review asset compatibility.');
await mkdir(root + 'public/models', { recursive: true });
await mkdir(root + 'public/vendor', { recursive: true });
await cp(root + 'node_modules/@mediapipe/tasks-vision/wasm', root + 'public/wasm', { recursive: true });
await cp(root + 'node_modules/@mediapipe/tasks-vision/vision_bundle.js', root + 'public/vendor/vision_bundle.js');
for (const model of models) {
  model.file = `blaze_face_${model.name}_range.tflite`;
  model.url = `https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_${model.name}_range/float16/1/${model.file}`;
  let bytes;
  try { bytes = await readFile(root + 'public/models/' + model.file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(model.url);
    if (!response.ok) throw new Error(`Model download failed: ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== model.sha256) {
    throw new Error(`Model checksum mismatch: ${model.file}`);
  }
  await writeFile(root + 'public/models/' + model.file, bytes);
}
await writeFile(root + 'public/models/manifest.json', JSON.stringify({ sdk: pkg.version, license: 'Apache-2.0', models }, null, 2) + '\n');
console.log('Pinned model checksums verified; matching MediaPipe runtime copied.');
