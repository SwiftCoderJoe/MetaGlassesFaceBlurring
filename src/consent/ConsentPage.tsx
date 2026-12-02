import { useEffect, useState } from 'react';
import { consentApi, revocationUrl, type RegistrationLookup } from '../identity/RegistrationClient';
import '../app/styles.css';

// The registered person's side of the local-cloud hybrid design, standing in
// for a page on the platform's own site. It talks only to the registration
// service. Revocation secrets are created and kept here, so the wearer never
// holds them and cannot block a revocation.
interface Saved { id: string; revokeToken: string; approvedAt: number }
const KEY = 'my-face-registrations';

function loadSaved(): Saved[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(item => typeof item?.id === 'string' && typeof item?.revokeToken === 'string') : [];
  } catch { return []; }
}
function storeSaved(items: Saved[]) { localStorage.setItem(KEY, JSON.stringify(items)); }

function secret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const describe = (status: RegistrationLookup['status']) => ({
  pending: 'Waiting for your decision',
  active: 'Active: their glasses will not blur your face',
  revoked: 'Ended: you are blurred again',
  expired: 'Expired without approval',
  unknown: 'Not found',
}[status]);

export default function ConsentPage() {
  const params = new URLSearchParams(location.hash.slice(1));
  const id = params.get('id') ?? '';
  const [approveToken, setApproveToken] = useState(params.get('approve') ?? '');
  const [revokeToken, setRevokeToken] = useState(params.get('revoke') ?? loadSaved().find(item => item.id === id)?.revokeToken ?? '');
  const [lookup, setLookup] = useState<RegistrationLookup | null>(null);
  const [saved, setSaved] = useState<(Saved & { status?: RegistrationLookup['status'] })[]>(loadSaved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh(currentToken = revokeToken || approveToken) {
    if (id && currentToken) {
      try { setLookup(await consentApi.lookup(id, currentToken)); }
      catch (error) { setError(error instanceof Error ? error.message : 'This registration could not be loaded.'); }
    }
    const items = loadSaved();
    setSaved(await Promise.all(items.map(async item => {
      try { return { ...item, status: (await consentApi.lookup(item.id, item.revokeToken)).status }; }
      catch { return { ...item, status: 'unknown' as const }; }
    })));
  }
  useEffect(() => { void refresh(); }, []);

  // Each action returns its notice and the secret to reload this registration with.
  async function act(action: () => Promise<[string, string?]>) {
    setBusy(true); setError(''); setNotice('');
    try { const [message, token] = await action(); setNotice(message); await refresh(token); }
    catch (error) { setError(error instanceof Error ? error.message : 'The request failed.'); }
    finally { setBusy(false); }
  }

  const approve = () => act(async () => {
    const token = secret();
    await consentApi.approve(id, approveToken, token);
    storeSaved([...loadSaved().filter(item => item.id !== id), { id, revokeToken: token, approvedAt: Date.now() }]);
    // Replace the spent approval link with this person's private revocation link.
    history.replaceState(null, '', revocationUrl(id, token));
    setApproveToken(''); setRevokeToken(token);
    return ['Approved. You can revoke at any time from this page; the revocation link is saved in this browser.', token];
  });
  const decline = () => act(async () => { await consentApi.decline(id, approveToken); return ['Declined. Their glasses will keep blurring your face.']; });
  const revoke = (target: string, token: string) => act(async () => {
    await consentApi.revoke(target, token);
    return ['Revoked. Their device deletes your face data the next time it syncs, and blurs you again.'];
  });

  return <main className="app-shell consent-page">
    <h1>Face registration</h1>
    <p className="consent-intro">Someone wants to register your face so that their smart glasses do <strong>not</strong> blur you. Everyone who isn’t registered is blurred.</p>
    <ul className="consent-facts">
      <li>Your face data stays on their device. This service stores only a registration ID and its status, without your name or your face.</li>
      <li>You can revoke at any time from this page, without asking them. Their device then deletes your face data and blurs you again.</li>
      <li>If their device can’t reach this service, it blurs everyone, including you.</li>
    </ul>

    {id && <section className="result-panel consent-card" aria-label="This registration">
      <div className="result-header"><h2>This registration</h2><span data-testid="registration-status">{lookup ? describe(lookup.status) : !(approveToken || revokeToken) ? 'Link incomplete' : error ? 'Unavailable' : 'Loading…'}</span></div>
      <div className="consent-actions">
        {lookup?.status === 'pending' && approveToken && <>
          <button className="primary" disabled={busy} onClick={() => void approve()}>Approve: don’t blur my face</button>
          <button disabled={busy} onClick={() => void decline()}>Decline</button>
        </>}
        {lookup?.status === 'active' && revokeToken && <>
          <button disabled={busy} onClick={() => void revoke(id, revokeToken)}>Revoke my registration</button>
          <p className="input-hint">Your private revocation link: <a href={revocationUrl(id, revokeToken)}>save or bookmark this link</a>. Don’t share it.</p>
        </>}
      </div>
    </section>}

    {error && <div className="error-message" role="alert">{error}</div>}
    <div role="status" aria-live="polite" className="consent-notice">{notice}</div>

    <section className="consent-saved" aria-labelledby="saved-heading">
      <h2 id="saved-heading">Registrations you approved in this browser</h2>
      {saved.length === 0 ? <p className="input-hint">None.</p> : <ul className="people-list">
        {saved.map(item => <li key={item.id}>
          <div><strong>Approved {new Date(item.approvedAt).toLocaleString()}</strong><span className="result-detail">{item.status ? describe(item.status) : 'Checking…'}</span></div>
          {item.status === 'active' && <button disabled={busy} onClick={() => void revoke(item.id, item.revokeToken)}>Revoke</button>}
        </li>)}
      </ul>}
    </section>
  </main>;
}
