import { useEffect, useRef, useState } from 'react';
import { CameraPipeline, type CameraMetrics } from '../pipeline/CameraPipeline';
import type { IdentityPolicy } from '../policies/IdentityPolicy';

type CameraState = 'stopped' | 'starting' | 'running' | 'paused' | 'error';

export default function CameraWorkspace({ policy }: { policy?: IdentityPolicy }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pipeline = useRef<CameraPipeline | null>(null);
  const snapshotUrl = useRef<string | null>(null);
  const wanted = useRef(false);
  const selected = useRef('');
  const session = useRef(0);
  const startSession = useRef<() => void>(() => {});
  const [state, setState] = useState<CameraState>('stopped');
  const [error, setError] = useState('');
  const [metrics, setMetrics] = useState<CameraMetrics | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function clearSnapshot() {
    if (snapshotUrl.current) URL.revokeObjectURL(snapshotUrl.current);
    snapshotUrl.current = null; setSnapshot(null); setSaving(false);
  }

  function stop(next: CameraState = 'stopped') {
    session.current++; pipeline.current?.stop(); pipeline.current = null;
    setMetrics(null); clearSnapshot(); setState(next);
  }

  async function refreshDevices() {
    try { setDevices((await navigator.mediaDevices?.enumerateDevices() ?? []).filter(device => device.kind === 'videoinput')); }
    catch { /* Capture can still work if camera enumeration is unavailable. */ }
  }

  function start() {
    stop(); setError(''); wanted.current = true;
    if (document.hidden) { setState('paused'); return; }
    const current = session.current;
    setState('starting');
    try {
      const active = new CameraPipeline(canvas.current!, {
        onFrame(value) { if (session.current === current) { setMetrics(value); setState('running'); } },
        onError(message) { if (session.current === current) { wanted.current = false; stop('error'); setError(message); } },
      }, undefined, policy);
      pipeline.current = active;
      void active.start(selected.current || undefined).then(() => { if (session.current === current) void refreshDevices(); });
    } catch (error) { wanted.current = false; stop('error'); setError(error instanceof Error ? error.message : 'The camera could not start.'); }
  }
  startSession.current = start;

  useEffect(() => {
    void refreshDevices();
    const visibility = () => {
      if (!wanted.current) return;
      if (document.hidden) stop('paused');
      else startSession.current();
    };
    const pagehide = () => { wanted.current = false; stop(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pagehide);
    navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);
    return () => {
      wanted.current = false; session.current++; pipeline.current?.stop();
      if (snapshotUrl.current) URL.revokeObjectURL(snapshotUrl.current);
      document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', pagehide);
      navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices);
    };
  }, []);

  async function takeSnapshot() {
    const active = pipeline.current, current = session.current;
    if (!active) return;
    clearSnapshot(); setError(''); setSaving(true);
    try {
      const blob = await active.snapshot();
      if (current !== session.current) return;
      const url = URL.createObjectURL(blob); snapshotUrl.current = url; setSnapshot(url);
    } catch (error) { if (current === session.current) setError(error instanceof Error ? error.message : 'Snapshot failed.'); }
    finally { if (current === session.current) setSaving(false); }
  }

  return <div className="workspace">
    <section className="input-panel" aria-labelledby="camera-controls-heading">
      <h2 id="camera-controls-heading">Camera</h2>
      <label className="camera-label" htmlFor="camera-select">Camera</label>
      <select id="camera-select" value={deviceId} onChange={event => {
        const value = event.target.value; selected.current = value; setDeviceId(value);
        if (wanted.current) start();
      }}>
        <option value="">Default camera</option>
        {devices.filter(device => device.deviceId).map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
      </select>
      {state === 'stopped' || state === 'error' ? <button onClick={start}>Start camera</button> : <button onClick={() => { wanted.current = false; stop(); setError(''); }}>Stop camera</button>}
    </section>
    <section className="result-panel" aria-label="Camera workspace">
      <div className="result-header"><h2>Processed preview</h2><span className={`state-pill state-${state}`}>{state === 'running' ? 'Live' : state === 'starting' ? 'Starting' : state === 'paused' ? 'Paused' : state === 'error' ? 'Error' : 'Stopped'}</span></div>
      <div className="preview" aria-busy={state === 'starting'}>
        <canvas ref={canvas} data-testid="processed-camera" aria-label="Processed camera preview" hidden={!metrics}/>
        {!metrics && <p className="empty-state">{state === 'starting' ? 'Starting camera… Allow camera access if prompted.' : state === 'paused' ? 'Camera paused while tab is hidden' : state === 'error' ? 'Camera unavailable' : 'Start camera to preview'}</p>}
      </div>
      {error && <div className="error-message" role="alert">{error}</div>}
      <div className="result-footer"><div className="result-info" role="status" aria-live="off">
        {metrics && <><span>{metrics.faceCount} {metrics.faceCount === 1 ? 'face' : 'faces'} detected{metrics.visibleNames.length ? ` · visible: ${metrics.visibleNames.join(', ')}` : ''}</span><span className="result-detail">{metrics.width} × {metrics.height} · {Math.round(metrics.fps)} FPS · {Math.round(metrics.latencyMs)} ms/frame</span></>}
      </div><div className="output-actions">
        <button disabled={!metrics || saving} onClick={() => void takeSnapshot()}>{saving ? 'Preparing…' : 'Take snapshot'}</button>
        {snapshot && <a className="button" href={snapshot} download="camera-blurred.png">Download PNG</a>}
      </div></div>
    </section>
  </div>;
}
