import { useEffect, useMemo, useState } from 'react';
import CameraWorkspace from './CameraWorkspace';
import PeopleWorkspace from './PeopleWorkspace';
import { FaceRegistry, MemoryStorage, SYNC_INTERVAL_MS, type RegisteredPerson } from '../identity/FaceRegistry';
import { httpRegistrationClient } from '../identity/RegistrationClient';
import { sharedEmbedder } from '../identity/FaceEmbedder';
import { RegisteredFacePolicy } from '../policies/IdentityPolicy';
import './styles.css';

function useRegistry() {
  const [registry, setRegistry] = useState<FaceRegistry | null>(null);
  const [people, setPeople] = useState<readonly RegisteredPerson[]>([]);
  const [warning, setWarning] = useState('');
  const [syncNotice, setSyncNotice] = useState('');
  useEffect(() => {
    let active = true, unsubscribe = () => {}, timer: ReturnType<typeof setInterval> | undefined;
    const ready = (opened: FaceRegistry) => {
      if (!active) return;
      setRegistry(opened); setPeople(opened.people());
      unsubscribe = opened.subscribe(() => {
        setPeople(opened.people());
        setSyncNotice(opened.syncError ? `${opened.syncError} Everyone is blurred until it reconnects.` : '');
      });
      const sync = async () => {
        const result = await opened.sync();
        if (!active) return;
        const messages = [
          ...result.approved.map(name => `${name} approved their registration and will stay visible.`),
          ...result.ended.map(name => `${name}’s registration ended. Their face data was deleted and they are blurred again.`),
        ];
        if (messages.length) setSyncNotice(messages.join(' '));
      };
      void sync();
      timer = setInterval(() => void sync(), SYNC_INTERVAL_MS);
    };
    FaceRegistry.open(httpRegistrationClient).then(ready, async () => {
      setWarning('Browser storage is unavailable, so registrations last only until this page is closed.');
      ready(await FaceRegistry.open(httpRegistrationClient, new MemoryStorage()));
    });
    return () => { active = false; unsubscribe(); clearInterval(timer); };
  }, []);
  // The policy sees only approved people, and no one while sync is stale.
  const policy = useMemo(() => registry ? new RegisteredFacePolicy({ people: () => registry.exemptable() }, sharedEmbedder) : undefined, [registry]);
  return { registry, people, policy, warning, syncNotice };
}

export default function App() {
  const [mode, setMode] = useState<'camera' | 'people'>('camera');
  const { registry, people, policy, warning, syncNotice } = useRegistry();

  return <>
  <header className="topbar">
    <div className="topbar-inner">
      <div className="brand">
        <h1>Face blurring</h1>
        <p className="app-subtitle">Processed on device</p>
      </div>
      <div className="source-tabs" role="group" aria-label="Mode">
        <button aria-pressed={mode === 'camera'} onClick={() => setMode('camera')}>Live camera</button>
        <button aria-pressed={mode === 'people'} onClick={() => setMode('people')}>Registered people <span className="tab-count">({people.length})</span></button>
      </div>
    </div>
  </header>
  <main className="app-shell">
    {warning && <div className="error-message" role="alert">{warning}</div>}
    {mode === 'people'
      ? (registry ? <PeopleWorkspace registry={registry} people={people} syncNotice={syncNotice}/> : <p className="empty-state">Opening registry…</p>)
      : <CameraWorkspace policy={policy}/>}
  </main>
  </>;
}
