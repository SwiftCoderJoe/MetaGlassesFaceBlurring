import { existsSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

// The repository ships no photos of people. Tests that need the real face
// models read consenting sample photos from tests/fixtures/faces/ and are
// skipped when they are absent (see tests/fixtures/README.md).
const FACES_DIR = 'tests/fixtures/faces';
function findFace(name: string): string | undefined {
  for (const ext of ['png', 'jpg', 'jpeg']) {
    const path = `${FACES_DIR}/${name}.${ext}`;
    if (existsSync(path)) return path;
  }
}
/** A photo with exactly one face. */
export const portraitPath = findFace('portrait');
/** A photo with two or more faces, none of them the portrait's person. */
export const groupPath = findFace('group');
export const MISSING_FACES = `Add consenting sample photos to ${FACES_DIR}/ to run this test; see tests/fixtures/README.md.`;

// Snapshots are pixel-exact copies of the processed frame: an unblurred photo
// differs from its source by 0, and a blurred single-face portrait by several units.
export const BLURRED_PHOTO_DIFFERENCE = 1;

export function dataUrl(path: string): string {
  const type = path.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return `data:${type};base64,${readFileSync(path).toString('base64')}`;
}

declare global {
  interface Window {
    cameraTest: {
      requests: MediaStreamConstraints[];
      streams: MediaStream[];
      grant: (() => void)[];
      offsetX: number;
      image: string;
      source?: HTMLCanvasElement;
      drawn?: { x: number; y: number; width: number; height: number };
      setHidden(hidden: boolean): void;
    };
  }
}

export interface SyntheticCameraOptions {
  permission?: 'allow' | 'deny' | 'defer';
  wide?: boolean;
  /** Named image data URLs; the stream shows `window.cameraTest.image`, or a plain pattern when unset. */
  images?: Record<string, string>;
  initialImage?: string;
}

// Replaces getUserMedia with a canvas stream, so tests never touch a physical webcam.
export async function syntheticCamera(page: Page, { permission = 'allow', wide = false, images = {}, initialImage = '' }: SyntheticCameraOptions = {}) {
  await page.addInitScript(({ permission, wide, images, initialImage }) => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    window.cameraTest = { requests: [], streams: [], grant: [], offsetX: 0, image: initialImage, setHidden(value) { hidden = value; document.dispatchEvent(new Event('visibilitychange')); } };
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [
      { kind: 'videoinput', deviceId: 'camera-a', label: 'Test camera A', groupId: 'a' },
      { kind: 'videoinput', deviceId: 'camera-b', label: 'Test camera B', groupId: 'b' },
    ] });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
      window.cameraTest.requests.push(constraints);
      if (permission === 'deny') throw new DOMException('Denied for this test', 'NotAllowedError');
      const decoded: Record<string, HTMLImageElement> = {};
      for (const [name, url] of Object.entries(images)) { const image = new Image(); image.src = url; await image.decode(); decoded[name] = image; }
      const canvas = document.createElement('canvas'); canvas.width = wide ? 1280 : 640; canvas.height = wide ? 720 : 480;
      const context = canvas.getContext('2d')!;
      window.cameraTest.source = canvas;
      const draw = () => {
        const { offsetX } = window.cameraTest;
        context.fillStyle = '#e5e9ef'; context.fillRect(0, 0, canvas.width, canvas.height);
        const image = decoded[window.cameraTest.image];
        if (image) {
          // Fit the photo to the frame height, centered, keeping its aspect ratio.
          const height = canvas.height, width = Math.round(height * image.naturalWidth / image.naturalHeight);
          const drawn = { x: Math.round((canvas.width - width) / 2) + offsetX, y: 0, width, height };
          context.drawImage(image, drawn.x, drawn.y, drawn.width, drawn.height);
          window.cameraTest.drawn = drawn;
        } else {
          context.fillStyle = '#7a8aa0'; context.fillRect(canvas.width / 2 - 80 + offsetX, canvas.height / 2 - 100, 160, 200);
        }
        // A corner marker lets tests wait for processing of a changed source,
        // rather than accidentally checking the preceding frame.
        context.fillStyle = `rgb(${offsetX + 128},90,90)`; context.fillRect(0, 0, 16, 16);
      };
      draw(); const stream = canvas.captureStream(30);
      const interval = setInterval(draw, 33);
      const track = stream.getVideoTracks()[0]; const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(interval); stop(); };
      window.cameraTest.streams.push(stream);
      if (permission === 'defer') await new Promise<void>(resolve => window.cameraTest.grant.push(resolve));
      return stream;
    } });
  }, { permission, wide, images, initialImage });
}

/**
 * Compares the downloaded snapshot (the processed preview) with the synthetic
 * source frame: mean absolute red-channel difference inside the drawn photo,
 * and in a background strip at the left edge that no face mask reaches.
 */
export async function snapshotDifference(page: Page): Promise<{ photo: number; background: number; width: number; height: number }> {
  return page.evaluate(async () => {
    const link = document.querySelector<HTMLAnchorElement>('a[download]');
    const source = window.cameraTest.source, drawn = window.cameraTest.drawn;
    if (!link || !source || !drawn) throw new Error('Snapshot, source frame, or drawn photo is missing.');
    const image = new Image(); image.src = link.href; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const output = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const input = source.getContext('2d')!.getImageData(0, 0, source.width, source.height).data;
    const mean = (x0: number, x1: number, y0: number, y1: number) => {
      let total = 0, count = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const offset = (y * source.width + x) * 4; total += Math.abs(input[offset] - output[offset]); count++; }
      return total / count;
    };
    return {
      photo: mean(Math.max(drawn.x, 0), Math.min(drawn.x + drawn.width, source.width), 20, source.height),
      background: mean(0, Math.min(40, Math.max(drawn.x, 1)), 20, source.height),
      width: canvas.width, height: canvas.height,
    };
  });
}
