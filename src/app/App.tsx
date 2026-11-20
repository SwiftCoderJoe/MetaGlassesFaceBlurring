import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { processImage, type ImageResult } from '../pipeline/processImage';
import CameraWorkspace from './CameraWorkspace';
import './styles.css';

type ReadyResult = ImageResult & { url: string; filename: string };

export default function App() {
  const [mode, setMode] = useState<'image' | 'camera'>('image');
  const [result, setResult] = useState<ReadyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filename, setFilename] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  const generation = useRef(0);

  const clearOutput = () => {
    if (url.current) { URL.revokeObjectURL(url.current); url.current = null; }
    setResult(null);
  };
  useEffect(() => () => { abort.current?.abort(); if (url.current) URL.revokeObjectURL(url.current); }, []);

  async function select(file: File) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const current = ++generation.current;
    clearOutput(); setError(''); setBusy(true); setFilename(file.name);
    try {
      const processed = await processImage(file, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(processed.blob);
      url.current = objectUrl;
      setResult({ ...processed, url: objectUrl, filename: `${file.name.replace(/\.[^.]+$/, '') || 'image'}-blurred.png` });
    } catch (error) {
      if (current === generation.current && !controller.signal.aborted) setError(error instanceof Error ? error.message : 'Processing failed. Please try another image.');
    } finally { if (current === generation.current) setBusy(false); }
  }

  async function sample(name: 'portrait' | 'group') {
    // Bundled public-domain NASA samples; user-selected images are never fetched or uploaded.
    const file = name === 'portrait' ? 'astronaut.png' : 'crew.png';
    const current = generation.current;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}examples/${file}`);
      if (!response.ok) throw new Error('The sample image could not be loaded.');
      const blob = await response.blob();
      if (current === generation.current) await select(new File([blob], file, { type: 'image/png' }));
    } catch (error) { if (current === generation.current) setError(error instanceof Error ? error.message : 'The sample could not be loaded.'); }
  }

  function onFile(event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; if (file) void select(file); event.target.value = ''; }
  function onDrop(event: DragEvent) { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files[0]; if (file) void select(file); }
  function reset() { generation.current++; abort.current?.abort(); clearOutput(); setBusy(false); setError(''); setFilename(''); }

  return <main className="app-shell">
    <h1>Face blurring PoC</h1>
    <div className="source-tabs" role="group" aria-label="Input source">
      <button aria-pressed={mode === 'image'} onClick={() => { if (mode !== 'image') { reset(); setMode('image'); } }}>Image</button>
      <button aria-pressed={mode === 'camera'} onClick={() => { if (mode !== 'camera') { reset(); setMode('camera'); } }}>Live camera</button>
    </div>
    {mode === 'camera' ? <CameraWorkspace/> : <div className="workspace">
      <section className="input-panel" aria-labelledby="image-controls-heading">
        <h2 id="image-controls-heading">Image</h2>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={onFile} className="visually-hidden" aria-label="Choose image" data-testid="image-input"/>
        <button onClick={() => input.current?.click()}>Choose an image</button>
        <p className="input-hint">JPG, PNG, WebP · Max 20 MB / 12 MP</p>
        <h3>Samples</h3>
        <div className="sample-buttons">
          <button disabled={busy} onClick={() => void sample('portrait')}>Portrait</button>
          <button disabled={busy} onClick={() => void sample('group')}>Group photo</button>
        </div>
      </section>
      <section className="result-panel" aria-label="Image workspace">
        <div className="result-header"><h2>Processed preview</h2></div>
        <div className={`preview ${dragging ? 'dragging' : ''}`} onDragOver={e=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={onDrop} aria-busy={busy}>
          {result ? <img src={result.url} alt={`Processed image with ${result.faceCount} ${result.faceCount === 1 ? 'face' : 'faces'} blurred`} data-testid="processed-image"/> : <p className="empty-state">{busy ? 'Processing…' : 'Drop an image here'}</p>}
        </div>
        {error && <div className="error-message" role="alert">{error}</div>}
        <div className="result-footer">
          <div className="result-info" role="status" aria-live="polite">
            <span>{result ? `${result.faceCount} ${result.faceCount === 1 ? 'face' : 'faces'} blurred` : busy ? 'Processing locally' : error ? 'Processing failed' : 'No image selected'}</span>
            {(result || filename) && <span className="result-detail">{result ? `${result.width} × ${result.height} · ${Math.round(result.inferenceMs)} ms detection` : filename}</span>}
          </div>
          <div className="output-actions">
            {(result || error || busy) && <button onClick={reset}>Clear image</button>}
            {result ? <a className="button" href={result.url} download={result.filename}>Download PNG</a> : <button disabled>Download PNG</button>}
          </div>
        </div>
      </section>
    </div>}
  </main>;
}
