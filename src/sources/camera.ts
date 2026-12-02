export interface CameraSource {
  video: HTMLVideoElement;
  stream: MediaStream;
  close(): void;
}

export const MAX_CAMERA_WIDTH = 1280;
export const MAX_CAMERA_HEIGHT = 720;

export function boundedCameraSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_CAMERA_WIDTH / videoWidth, MAX_CAMERA_HEIGHT / videoHeight);
  return { width: Math.max(1, Math.round(videoWidth * scale)), height: Math.max(1, Math.round(videoHeight * scale)) };
}

export function cameraError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError': return 'Camera access was denied. Allow camera access in your browser’s site settings, then try again.';
      case 'NotFoundError': return 'No camera was found. Connect a camera, then try again.';
      case 'NotReadableError': return 'The camera could not start. Close other apps using it, then try again.';
      case 'OverconstrainedError': return 'The selected camera is unavailable. Choose another camera.';
    }
  }
  return error instanceof Error ? error.message : 'The camera could not start. Please try again.';
}

export async function openCamera(signal: AbortSignal, deviceId?: string): Promise<CameraSource> {
  signal.throwIfAborted();
  if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera capture requires localhost or HTTPS in a current Chrome or Edge browser.');
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  let stream: MediaStream | undefined;
  const close = () => { stream?.getTracks().forEach(track => track.stop()); video.pause(); video.srcObject = null; };
  const abort = () => close();
  signal.addEventListener('abort', abort, { once: true });
  try {
    // getUserMedia cannot be cancelled. Release a late permission grant even after
    // this session has stopped, without attaching its stream to a new session.
    stream = await new Promise<MediaStream>((resolve, reject) => {
      const cancelled = () => reject(signal.reason);
      signal.addEventListener('abort', cancelled, { once: true });
      navigator.mediaDevices.getUserMedia({ audio: false, video: {
        width: { ideal: MAX_CAMERA_WIDTH }, height: { ideal: MAX_CAMERA_HEIGHT }, frameRate: { ideal: 30, max: 30 },
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      } }).then(value => {
        signal.removeEventListener('abort', cancelled);
        if (signal.aborted) { value.getTracks().forEach(track => track.stop()); reject(signal.reason); }
        else resolve(value);
      }, error => { signal.removeEventListener('abort', cancelled); reject(error); });
    });
    signal.throwIfAborted();
    video.srcObject = stream;
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: unknown) => {
        clearTimeout(timer); video.removeEventListener('loadeddata', loaded); video.removeEventListener('error', failed); signal.removeEventListener('abort', cancelled);
        error ? reject(error) : resolve();
      };
      const loaded = () => finish();
      const failed = () => finish(new Error('The camera did not provide a readable video frame.'));
      const cancelled = () => finish(signal.reason);
      const timer = setTimeout(() => finish(new Error('The camera took too long to start. Please try again.')), 15000);
      video.addEventListener('loadeddata', loaded, { once: true }); video.addEventListener('error', failed, { once: true }); signal.addEventListener('abort', cancelled, { once: true });
      void video.play().catch(error => finish(error));
    });
    signal.throwIfAborted();
    if (!video.videoWidth || !video.videoHeight) throw new Error('The camera returned an empty frame.');
    return { video, stream, close: () => { signal.removeEventListener('abort', abort); close(); } };
  } catch (error) { signal.removeEventListener('abort', abort); close(); throw error; }
}
