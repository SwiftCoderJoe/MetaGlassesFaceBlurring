import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

// The simulated platform service from the local-cloud hybrid design. It stores
// only a registration ID, its status, timestamps, and hashes of the secrets
// that authorize changes. Names and face descriptors never reach it; they stay
// on the wearer's device.
export type RegistrationStatus = 'pending' | 'active' | 'revoked' | 'expired';
export type ReportedStatus = RegistrationStatus | 'unknown';

export interface RegistrationRecord {
  id: string;
  status: RegistrationStatus;
  createdAt: number;
  approvedAt?: number;
  endedAt?: number;
  deviceTokenHash: string;
  // Approves or declines only while pending; afterwards it can only check status.
  approvalTokenHash: string;
  // Set by the registered person's own browser at approval time.
  revokeTokenHash?: string;
}

export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(24).toString('base64url');
function matches(candidate: unknown, expected: string | undefined): boolean {
  if (typeof candidate !== 'string' || !candidate || !expected) return false;
  const a = Buffer.from(hash(candidate), 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export class RegistrationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class RegistrationStore {
  private records = new Map<string, RegistrationRecord>();

  constructor(records: RegistrationRecord[] = [], private persist: (records: RegistrationRecord[]) => void = () => {}) {
    for (const record of records) this.records.set(record.id, record);
  }

  private save() { this.persist([...this.records.values()]); }

  private get(id: unknown, now: number): RegistrationRecord {
    const record = typeof id === 'string' ? this.records.get(id) : undefined;
    if (!record) throw new RegistrationError(404, 'This registration does not exist.');
    if (record.status === 'pending' && now - record.createdAt > PENDING_TTL_MS) {
      record.status = 'expired'; record.endedAt = now; this.save();
    }
    return record;
  }

  // Called by the wearer's device. The approval token is forwarded to the
  // person being registered; the device token lets the wearer withdraw it.
  create(now = Date.now()) {
    const id = randomUUID(), deviceToken = token(), approvalToken = token();
    this.records.set(id, { id, status: 'pending', createdAt: now, deviceTokenHash: hash(deviceToken), approvalTokenHash: hash(approvalToken) });
    this.save();
    return { id, deviceToken, approvalToken };
  }

  // For the consent page: requires the approval or revocation secret.
  lookup(id: unknown, secret: unknown, now = Date.now()) {
    const record = this.get(id, now);
    if (!matches(secret, record.approvalTokenHash) && !matches(secret, record.revokeTokenHash)) throw new RegistrationError(403, 'This link is not valid for this registration.');
    return { id: record.id, status: record.status, createdAt: record.createdAt, approvedAt: record.approvedAt };
  }

  approve(id: unknown, approvalToken: unknown, revokeToken: unknown, now = Date.now()) {
    const record = this.get(id, now);
    if (record.status !== 'pending' || !matches(approvalToken, record.approvalTokenHash)) throw new RegistrationError(403, 'This approval link is no longer valid.');
    if (typeof revokeToken !== 'string' || revokeToken.length < 16) throw new RegistrationError(400, 'A revocation secret is required.');
    Object.assign(record, { status: 'active', approvedAt: now, revokeTokenHash: hash(revokeToken) });
    this.save();
    return { status: record.status };
  }

  decline(id: unknown, approvalToken: unknown, now = Date.now()) {
    const record = this.get(id, now);
    if (record.status !== 'pending' || !matches(approvalToken, record.approvalTokenHash)) throw new RegistrationError(403, 'This approval link is no longer valid.');
    Object.assign(record, { status: 'revoked', endedAt: now });
    this.save();
    return { status: record.status };
  }

  // Either party can end a registration: the person with their revocation
  // secret, independently of the wearer, or the wearer with the device token.
  revoke(id: unknown, secret: { revokeToken?: unknown; deviceToken?: unknown }, now = Date.now()) {
    const record = this.get(id, now);
    if (!matches(secret.revokeToken, record.revokeTokenHash) && !matches(secret.deviceToken, record.deviceTokenHash)) throw new RegistrationError(403, 'You cannot revoke this registration.');
    if (record.status === 'pending' || record.status === 'active') {
      Object.assign(record, { status: 'revoked', endedAt: now });
        this.save();
    }
    return { status: record.status };
  }

  // Polled by wearer devices. Random UUIDs reveal nothing beyond their status.
  statuses(ids: unknown, now = Date.now()): Record<string, ReportedStatus> {
    if (!Array.isArray(ids) || ids.length > 500 || !ids.every(id => typeof id === 'string')) throw new RegistrationError(400, 'Invalid registration IDs.');
    const result: Record<string, ReportedStatus> = {};
    for (const id of ids as string[]) {
      try { result[id] = this.get(id, now).status; } catch { result[id] = 'unknown'; }
    }
    return result;
  }
}
