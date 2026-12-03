import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { FaceRegistry, RegisteredPerson } from '../identity/FaceRegistry';
import { sharedEmbedder } from '../identity/FaceEmbedder';
import { faceSample, SampleError } from '../identity/enroll';
import { decodeImage } from '../sources/image';
import { boundedCameraSize, openCamera, cameraError, type CameraSource } from '../sources/camera';
import { WorkerFaceDetector } from '../vision/WorkerFaceDetector';
import { consentUrl } from '../identity/RegistrationClient';

const RECOMMENDED_SAMPLES = 3;

export default function PeopleWorkspace({ registry, people, syncNotice }: { registry: FaceRegistry; people: readonly RegisteredPerson[]; syncNotice: string }) {
  const [name, setName] = useState('');
  const [samples, setSamples] = useState<Float32Array[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [cameraOn, setCameraOn] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const videoHost = useRef<HTMLDivElement>(null);
  const camera = useRef<{ source: CameraSource; abort: AbortController } | null>(null);
  const detector = useRef<{ mode: 'IMAGE' | 'VIDEO'; instance: WorkerFaceDetector } | null>(null);
  const frameId = useRef(0);

  async function getDetector(mode: 'IMAGE' | 'VIDEO') {
    if (detector.current && detector.current.mode !== mode) {
      detector.current.instance.dispose();
      detector.current = null;
    }
    if (!detector.current) {
      const created = new WorkerFaceDetector(mode);
      detector.current = { mode, instance: created };
      try { await created.initialize(); }
      catch (error) { created.dispose(); detector.current = null; throw error; }
    }
    return detector.current.instance;
  }

  function stopCamera() {
    camera.current?.abort.abort(); camera.current?.source.close(); camera.current?.source.video.remove();
    camera.current = null; setCameraOn(false);
  }

  // Face samples exist only in memory until the registration is saved.
  function resetForm() { setName(''); setSamples([]); stopCamera(); }

  useEffect(() => () => { stopCamera(); detector.current?.instance.dispose(); }, []);

  async function addSample(bitmap: ImageBitmap, mode: 'IMAGE' | 'VIDEO', timestamp?: number) {
    const sample = await faceSample(bitmap, await getDetector(mode), sharedEmbedder, ++frameId.current, timestamp);
    setSamples(current => [...current, sample]);
  }

  async function run(label: string, action: () => Promise<string | void>) {
    setBusy(true); setError(''); setStatus(label);
    try { setStatus((await action()) ?? ''); }
    catch (error) {
      // A failed worker cannot be reused; start a fresh one for the next sample.
      if (!(error instanceof SampleError)) { detector.current?.instance.dispose(); detector.current = null; }
      setStatus(''); setError(error instanceof Error ? error.message : 'The face sample could not be added.');
    } finally { setBusy(false); }
  }

  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!files.length) return;
    void run('Reading face samples locally…', async () => {
      for (const file of files) {
        const bitmap = await decodeImage(file);
        try { await addSample(bitmap, 'IMAGE'); } finally { bitmap.close(); }
      }
    });
  }

  function startCamera() {
    void run('Starting camera…', async () => {
      stopCamera();
      const abort = new AbortController();
      try {
        const source = await openCamera(abort.signal);
        camera.current = { source, abort };
        source.video.className = 'enroll-video';
        source.video.setAttribute('aria-label', 'Registration camera preview');
        videoHost.current?.append(source.video);
        setCameraOn(true);
      } catch (error) { abort.abort(); throw new Error(cameraError(error)); }
    });
  }

  function captureSample() {
    const active = camera.current;
    if (!active) return;
    void run('Capturing face sample…', async () => {
      const { video } = active.source;
      if (!video.videoWidth || !video.videoHeight) throw new Error('The camera did not provide a readable video frame.');
      const capturedAt = performance.now();
      const { width, height } = boundedCameraSize(video.videoWidth, video.videoHeight);
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas processing is unavailable.');
        context.drawImage(video, 0, 0, width, height);
        const bitmap = await createImageBitmap(canvas);
        try { await addSample(bitmap, 'VIDEO', capturedAt); } finally { bitmap.close(); }
      } finally { canvas.width = 0; }
    });
  }

  function save() {
    void run('Saving registration…', async () => {
      const person = await registry.add(name, samples);
      resetForm();
      return `Send ${person.name} their consent link. They stay blurred until they approve it.`;
    });
  }

  function remove(person: RegisteredPerson) {
    void run(`Removing ${person.name}…`, async () => {
      await registry.remove(person.id);
      return `${person.name} was removed. Their face data was deleted and they will be blurred again.`;
    });
  }

  function copyLink(person: RegisteredPerson) {
    if (!person.approvalToken) return;
    void run('Copying link…', async () => {
      await navigator.clipboard.writeText(consentUrl(person.id, person.approvalToken!));
      return `Consent link for ${person.name} copied.`;
    });
  }

  const canSave = !busy && name.trim().length > 0 && samples.length > 0;

  return <div className="workspace">
    <section className="input-panel" aria-labelledby="register-heading">
      <h2 id="register-heading">Register a person</h2>
      <label className="field-label" htmlFor="person-name">Name</label>
      <input id="person-name" className="text-input" value={name} onChange={event => setName(event.target.value)} autoComplete="off"/>
      <h3>Face samples ({samples.length}{samples.length < RECOMMENDED_SAMPLES ? ` of ${RECOMMENDED_SAMPLES} recommended` : ''})</h3>
      <input ref={fileInput} type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={onFiles} className="visually-hidden" aria-label="Choose face photos" data-testid="enroll-input"/>
      <div className="stack">
        <button disabled={busy} onClick={() => fileInput.current?.click()}>Add photos</button>
        {cameraOn
          ? <><button disabled={busy} onClick={captureSample}>Capture sample</button><button disabled={busy} onClick={stopCamera}>Stop camera</button></>
          : <button disabled={busy} onClick={startCamera}>Use camera</button>}
        {samples.length > 0 && <button disabled={busy} onClick={() => setSamples([])}>Discard samples</button>}
      </div>
      <div ref={videoHost} className="enroll-preview" hidden={!cameraOn}/>
      <p className="input-hint">Use pictures with only this person’s face, from slightly different angles. Face data is kept only on this device.</p>
      <button className="primary" disabled={!canSave} onClick={save}>Request consent</button>
      <p className="input-hint">This creates a consent link for the person. They stay blurred until they approve it, and they can revoke it later without asking you.</p>
    </section>
    <section className="result-panel" aria-label="Registered people">
      <div className="result-header"><h2>Registered people</h2><span>{people.length}</span></div>
      {people.length === 0
        ? <p className="empty-state padded">No one is registered yet. Every detected face is blurred.</p>
        : <ul className="people-list">
          {people.map(person => <li key={person.id}>
            <div>
              <span><strong>{person.name}</strong><span className={`status-badge ${person.status}`} data-testid={`status-${person.name}`}>{person.status === 'active' ? 'Approved' : 'Waiting for approval'}</span></span>
              <span className="result-detail">{person.embeddings.length} {person.embeddings.length === 1 ? 'sample' : 'samples'} · {person.status === 'active' && person.approvedAt ? `approved ${new Date(person.approvedAt).toLocaleDateString()}` : `requested ${new Date(person.createdAt).toLocaleDateString()}`}</span>
              {person.status === 'pending' && person.approvalToken && <div className="consent-link">
                <input readOnly value={consentUrl(person.id, person.approvalToken)} aria-label={`Consent link for ${person.name}`} onFocus={event => event.target.select()}/>
                <button disabled={busy} onClick={() => copyLink(person)}>Copy</button>
              </div>}
            </div>
            <button disabled={busy} onClick={() => remove(person)} aria-label={`Remove ${person.name}`}>Remove</button>
          </li>)}
        </ul>}
      {error && <div className="error-message" role="alert">{error}</div>}
      <div className="result-footer"><div className="result-info" role="status" aria-live="polite">
        <span>{status || syncNotice || 'Approved people stay visible in images and the live camera. Everyone else is blurred.'}</span>
      </div></div>
    </section>
  </div>;
}
