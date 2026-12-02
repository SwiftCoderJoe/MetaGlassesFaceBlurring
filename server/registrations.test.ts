import { describe, expect, it, vi } from 'vitest';
import { PENDING_TTL_MS, RegistrationStore } from './registrations';

const REVOKE = 'person-secret-0123456789';

describe('simulated registration service', () => {
  it('stores only IDs, statuses, timestamps, and token hashes', () => {
    const persist = vi.fn();
    const store = new RegistrationStore([], persist);
    const created = store.create(0);
    store.approve(created.id, created.approvalToken, REVOKE, 1);
    const [record] = persist.mock.lastCall![0];
    expect(Object.keys(record).sort()).toEqual(['approvalTokenHash', 'approvedAt', 'createdAt', 'deviceTokenHash', 'id', 'revokeTokenHash', 'status']);
    expect(JSON.stringify(record)).not.toContain(created.approvalToken);
    expect(JSON.stringify(record)).not.toContain(created.deviceToken);
    expect(JSON.stringify(record)).not.toContain(REVOKE);
  });
  it('requires the approval secret, which approves only once', () => {
    const store = new RegistrationStore();
    const { id, approvalToken } = store.create(0);
    expect(() => store.approve(id, 'wrong', REVOKE, 1)).toThrow();
    expect(store.lookup(id, approvalToken, 1).status).toBe('pending');
    store.approve(id, approvalToken, REVOKE, 1);
    expect(() => store.approve(id, approvalToken, REVOKE, 2)).toThrow();
    expect(() => store.decline(id, approvalToken, 2)).toThrow();
    expect(store.lookup(id, approvalToken, 2).status).toBe('active');
    expect(() => store.revoke(id, { revokeToken: approvalToken }, 2)).toThrow();
    expect(store.lookup(id, REVOKE, 2).status).toBe('active');
  });
  it('lets the person revoke independently, and the wearer withdraw, but no one else', () => {
    const store = new RegistrationStore();
    const a = store.create(0), b = store.create(0);
    store.approve(a.id, a.approvalToken, REVOKE, 1);
    expect(() => store.revoke(a.id, { revokeToken: 'guess' }, 2)).toThrow();
    expect(() => store.revoke(a.id, { deviceToken: b.deviceToken }, 2)).toThrow();
    expect(store.revoke(a.id, { revokeToken: REVOKE }, 2).status).toBe('revoked');
    expect(store.revoke(b.id, { deviceToken: b.deviceToken }, 2).status).toBe('revoked');
    expect(store.statuses([a.id, b.id, 'missing'], 3)).toEqual({ [a.id]: 'revoked', [b.id]: 'revoked', missing: 'unknown' });
  });
  it('declines and expires pending registrations', () => {
    const store = new RegistrationStore();
    const a = store.create(0), b = store.create(0);
    store.decline(a.id, a.approvalToken, 1);
    expect(store.statuses([a.id, b.id], PENDING_TTL_MS + 1)).toEqual({ [a.id]: 'revoked', [b.id]: 'expired' });
    expect(() => store.approve(b.id, b.approvalToken, REVOKE, PENDING_TTL_MS + 2)).toThrow();
  });
  it('rejects malformed status requests', () => {
    const store = new RegistrationStore();
    expect(() => store.statuses('x')).toThrow();
    expect(() => store.statuses([1])).toThrow();
  });
});
